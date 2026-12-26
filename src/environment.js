// @ts-check
/**
 * Batched static + instanced daytime Coastal Highway environment builder.
 * Low draw calls & low RAM for 50-60 FPS on 3 GB RAM Android GPUs:
 *  - Global ocean plane (1 draw)
 *  - Shoreline wave foam & shallow turquoise apron along left seawall (1 draw)
 *  - Right rocky cliffs, rolling green hills, left riprap boulders & central headland (1 batched draw)
 *  - Right W-beam steel guardrail ribbon (1 draw)
 *  - Instanced guardrail posts (1 draw)
 *  - Instanced street lamp poles along left seawall (1 draw)
 *  - Instanced yellow/black chevron curve signs auto-placed on bends (1 draw)
 *  - Instanced alpha-tested Mediterranean pine trees & scrub bushes (1 draw)
 */

import { BARRIER_HALF_WIDTH, ROAD_HALF_WIDTH, SHOULDER_WIDTH } from './road.js';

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

/** Deterministic smooth value noise for rocky cliff silhouettes. */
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

/**
 * Write column-major TRS matrix aligned to road tangent/right/up frame into Float32Array.
 * @param {Float32Array} out
 * @param {number} offset
 * @param {number} x @param {number} y @param {number} z
 * @param {number} rx @param {number} ry @param {number} rz
 * @param {number} ux @param {number} uy @param {number} uz
 * @param {number} fx @param {number} fy @param {number} fz
 * @param {number} sx @param {number} sy @param {number} sz
 */
function writeBasisMat(out, offset, x, y, z, rx, ry, rz, ux, uy, uz, fx, fy, fz, sx, sy, sz) {
  out[offset + 0] = rx * sx; out[offset + 1] = ry * sx; out[offset + 2] = rz * sx; out[offset + 3] = 0;
  out[offset + 4] = ux * sy; out[offset + 5] = uy * sy; out[offset + 6] = uz * sy; out[offset + 7] = 0;
  out[offset + 8] = fx * sz; out[offset + 9] = fy * sz; out[offset + 10] = fz * sz; out[offset + 11] = 0;
  out[offset + 12] = x; out[offset + 13] = y; out[offset + 14] = z; out[offset + 15] = 1;
}

/**
 * Compute smooth vertex normals for an indexed PNU buffer (8 floats per vertex).
 * @param {Float32Array} verts
 * @param {Uint32Array} indices
 */
function computeNormals(verts, indices) {
  const vCount = verts.length / 8;
  for (let i = 0; i < vCount; i++) {
    verts[i * 8 + 3] = 0;
    verts[i * 8 + 4] = 0;
    verts[i * 8 + 5] = 0;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 8;
    const ib = indices[i + 1] * 8;
    const ic = indices[i + 2] * 8;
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
    verts[b + 3] /= len;
    verts[b + 4] /= len;
    verts[b + 5] /= len;
  }
}

/**
 * Build coastal environment meshes and instanced transform arrays from RoadSpline.
 * @param {import('./road.js').RoadSpline} road
 */
export function buildCoastalEnvironment(road) {
  const n = road.sampleCount;
  const rand = makeRng(20261226);

  // -------------------------------------------------------------------------
  // 1. Shoreline wave foam apron extending left (-right) from seawall base
  // -------------------------------------------------------------------------
  const foamCols = 4;
  const foamVerts = new Float32Array((n + 1) * foamCols * 5);
  const foamIdx = new Uint32Array(n * (foamCols - 1) * 6);
  const foamDists = [8.5, 16.0, 30.0, 52.0];
  let fp = 0;
  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const sVal = i === n ? road.totalLength : road.s[idx];
    for (let c = 0; c < foamCols; c++) {
      const lat = -foamDists[c];
      foamVerts[fp++] = road.px[idx] + road.rx[idx] * lat;
      foamVerts[fp++] = 0.08 - c * 0.015;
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
      // Opposite order from road left-to-right because lat becomes MORE negative as c increases
      foamIdx[fi++] = a; foamIdx[fi++] = e; foamIdx[fi++] = b;
      foamIdx[fi++] = a; foamIdx[fi++] = d; foamIdx[fi++] = e;
    }
  }

  // -------------------------------------------------------------------------
  // 2. Right-side rocky cliffs + rolling green coastal hills + left riprap rocks
  //    AND central coastal headland dome filling inside of the clockwise loop
  // -------------------------------------------------------------------------
  // Step along spline every 2 samples (320 rings) to keep vertex budget lean on Android
  const step = 2;
  const rn = Math.floor(n / step);

  // Right coastal terrain strip profile (8 columns: craggier rock ledges near road)
  const hillOffsets = [
    { lat: 8.5, rise: -0.25 },
    { lat: 10.2, rise: 2.3 },
    { lat: 13.0, rise: 5.4 },
    { lat: 16.5, rise: 7.9 },
    { lat: 21.5, rise: 11.4 },
    { lat: 30.0, rise: 15.6 },
    { lat: 46.0, rise: 19.2 },
    { lat: 68.0, rise: 15.5 },
  ];
  const hCols = hillOffsets.length;
  const hillV = new Float32Array((rn + 1) * hCols * 8);
  const hillI = new Uint32Array(rn * (hCols - 1) * 6);

  // Also record foliage candidate transforms right on the generated terrain slopes!
  /** @type {number[]} */
  const foliageData = [];

  let hp = 0;
  for (let r = 0; r <= rn; r++) {
    const idx = (r * step) % n;
    const sVal = r === rn ? road.totalLength : road.s[idx];
    const px = road.px[idx], py = road.py[idx], pz = road.pz[idx];
    const rx = road.rx[idx], rz = road.rz[idx];

    for (let c = 0; c < hCols; c++) {
      const ho = hillOffsets[c];
      const wx = px + rx * ho.lat;
      const wz = pz + rz * ho.lat;
      const n1 = noise2(wx * 0.08, wz * 0.08);
      const n2 = noise2(wx * 0.24, wz * 0.24);
      const n3 = noise2(wx * 0.52, wz * 0.52);
      // Pronounced fractured rock outcrops along lower/mid cliff face
      const crag = c >= 1 && c <= 4
        ? (n1 - 0.45) * 4.8 + (n2 - 0.5) * 2.8 + (n3 - 0.5) * 1.15
        : c > 4 ? (n1 - 0.45) * 6.5 : 0;
      const wy = py + ho.rise + crag;

      hillV[hp++] = wx;
      hillV[hp++] = wy;
      hillV[hp++] = wz;
      hillV[hp++] = 0; hillV[hp++] = 1; hillV[hp++] = 0;
      hillV[hp++] = c / (hCols - 1);
      hillV[hp++] = sVal;

      // Scatter Mediterranean pines & low scrub bushes across rocky ledge & upper grassy ridge
      if (r < rn && c >= 2 && c <= 6) {
        const spawnProb = c === 2 ? 0.34 : c === 3 ? 0.42 : c === 4 ? 0.38 : 0.28;
        if (rand() < spawnProb) {
          const isPine = c >= 4 ? rand() < 0.68 : rand() < 0.20;
          const hScale = isPine ? 5.6 + rand() * 5.2 : 1.7 + rand() * 1.8;
          const widthMul = isPine ? 1.05 + rand() * 0.24 : 1.25 + rand() * 0.40;
          const sink = isPine ? 0.68 : 0.48;
          foliageData.push(
            wx + (rand() - 0.5) * 2.2,
            wy - sink,
            wz + (rand() - 0.5) * 2.2,
            hScale,
            isPine ? 0 : 1,
            rand(),
            widthMul,
            rand() * Math.PI * 2
          );
        }
      }
    }
  }
  let hi = 0;
  for (let r = 0; r < rn; r++) {
    const r0 = r * hCols, r1 = (r + 1) * hCols;
    for (let c = 0; c < hCols - 1; c++) {
      const a = r0 + c, b = r0 + c + 1, d = r1 + c, e = r1 + c + 1;
      hillI[hi++] = a; hillI[hi++] = b; hillI[hi++] = e;
      hillI[hi++] = a; hillI[hi++] = e; hillI[hi++] = d;
    }
  }
  computeNormals(hillV, hillI);

  // Left shoreline rocky boulders/riprap ledge along ocean base (3 columns)
  const ripCols = 3;
  const ripV = new Float32Array((rn + 1) * ripCols * 8);
  const ripI = new Uint32Array(rn * (ripCols - 1) * 6);
  let rp = 0;
  for (let r = 0; r <= rn; r++) {
    const idx = (r * step) % n;
    const sVal = r === rn ? road.totalLength : road.s[idx];
    const px = road.px[idx], py = road.py[idx], pz = road.pz[idx];
    const rx = road.rx[idx], rz = road.rz[idx];
    for (let c = 0; c < ripCols; c++) {
      const lat = -(8.4 + c * 3.1);
      const wx = px + rx * lat;
      const wz = pz + rz * lat;
      const bump = (noise2(wx * 0.28, wz * 0.28) - 0.35) * 2.0;
      const wy = c === 0 ? Math.min(py * 0.22, 1.3) + bump * 0.35 : c === 1 ? 0.8 + bump : -0.7;
      ripV[rp++] = wx;
      ripV[rp++] = wy;
      ripV[rp++] = wz;
      ripV[rp++] = 0; ripV[rp++] = 1; ripV[rp++] = 0;
      ripV[rp++] = -1.0; // negative uv.x disables road-shoulder AO
      ripV[rp++] = sVal;
    }
  }
  let ri = 0;
  for (let r = 0; r < rn; r++) {
    const r0 = r * ripCols, r1 = (r + 1) * ripCols;
    for (let c = 0; c < ripCols - 1; c++) {
      const a = r0 + c, b = r0 + c + 1, d = r1 + c, e = r1 + c + 1;
      ripI[ri++] = a; ripI[ri++] = e; ripI[ri++] = b;
      ripI[ri++] = a; ripI[ri++] = d; ripI[ri++] = e;
    }
  }
  computeNormals(ripV, ripI);

  // Central coastal mountain massif inside the loop so curves look backed by lush sunlit headlands
  const mRings = 10, mSegs = 28;
  const mVerts = new Float32Array((mRings + 1) * (mSegs + 1) * 8);
  const mIdx = new Uint32Array(mRings * mSegs * 6);
  const mCx = 128, mCz = -20; // centroid of our clockwise road loop
  let mp = 0;
  for (let ri2 = 0; ri2 <= mRings; ri2++) {
    const t = ri2 / mRings; // 0 = peak, 1 = outer skirt inside loop
    for (let si = 0; si <= mSegs; si++) {
      const ang = (si / mSegs) * Math.PI * 2;
      const radX = (14 + t * 140);
      const radZ = (14 + t * 185);
      const wx = mCx + Math.cos(ang) * radX;
      const wz = mCz + Math.sin(ang) * radZ;
      const nVal = noise2(wx * 0.024, wz * 0.024) * 14 + noise2(wx * 0.07, wz * 0.07) * 5;
      const wy = Math.pow(1 - t, 1.15) * 44 + nVal * (1 - t * 0.65) + 1.0 - t * 3.5;
      mVerts[mp++] = wx;
      mVerts[mp++] = wy;
      mVerts[mp++] = wz;
      mVerts[mp++] = 0; mVerts[mp++] = 1; mVerts[mp++] = 0;
      mVerts[mp++] = -1;
      mVerts[mp++] = 0;
    }
  }
  let mi = 0;
  for (let ri2 = 0; ri2 < mRings; ri2++) {
    for (let si = 0; si < mSegs; si++) {
      const a = ri2 * (mSegs + 1) + si;
      const b = a + 1;
      const d = a + (mSegs + 1);
      const e = d + 1;
      // Outward up normal (+Y): t increases outward, ang increases CCW in XZ (+X -> +Z)
      mIdx[mi++] = a; mIdx[mi++] = e; mIdx[mi++] = d;
      mIdx[mi++] = a; mIdx[mi++] = b; mIdx[mi++] = e;
    }
  }
  computeNormals(mVerts, mIdx);

  // Merge hills + riprap + central headland into ONE batched terrain buffer (1 draw call!)
  const terrainV = new Float32Array(hillV.length + ripV.length + mVerts.length);
  terrainV.set(hillV, 0);
  terrainV.set(ripV, hillV.length);
  terrainV.set(mVerts, hillV.length + ripV.length);

  const offRip = hillV.length / 8;
  const offM = (hillV.length + ripV.length) / 8;
  const terrainI = new Uint32Array(hillI.length + ripI.length + mIdx.length);
  terrainI.set(hillI, 0);
  for (let k = 0; k < ripI.length; k++) terrainI[hillI.length + k] = ripI[k] + offRip;
  for (let k = 0; k < mIdx.length; k++) terrainI[hillI.length + ripI.length + k] = mIdx[k] + offM;

  // -------------------------------------------------------------------------
  // 3. Distant horizon headland silhouette strip on far right-north coast (part of terrain feel)
  // -------------------------------------------------------------------------
  // Extra distant trees placed on central headland shoulder visible on the start straight
  for (let k = 0; k < 55; k++) {
    const ang = rand() * Math.PI * 2;
    const t = 0.25 + rand() * 0.55;
    const wx = mCx + Math.cos(ang) * (14 + t * 135);
    const wz = mCz + Math.sin(ang) * (14 + t * 175);
    const nVal = noise2(wx * 0.024, wz * 0.024) * 14 + noise2(wx * 0.07, wz * 0.07) * 5;
    const wy = Math.pow(1 - t, 1.15) * 44 + nVal * (1 - t * 0.65) + 1.0 - t * 3.5;
    foliageData.push(wx, wy - 0.5, wz, 7.5 + rand() * 5.0, 0, rand(), 1.12, rand() * 6.28);
  }

  // -------------------------------------------------------------------------
  // 4. Right-side continuous metal W-beam guardrail ribbon (1 static draw call)
  // -------------------------------------------------------------------------
  const railLat = ROAD_HALF_WIDTH + 1.15; // 8.15 m matches physical barrier closely!
  const railV = new Float32Array((n + 1) * 4 * 8);
  const railI = new Uint32Array(n * 3 * 6);
  // Front face (facing -right toward road) + top cap + back slight lip
  const railProf = [
    { lat: railLat, dy: 0.42, nDir: -1, u: 0 },
    { lat: railLat, dy: 0.80, nDir: -1, u: 1 },
    { lat: railLat + 0.14, dy: 0.80, nDir: 0, u: 0.5 },
    { lat: railLat + 0.14, dy: 0.42, nDir: 1, u: 0 },
  ];
  let rlp = 0;
  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const px = road.px[idx], py = road.py[idx], pz = road.pz[idx];
    const rx = road.rx[idx], rz = road.rz[idx];
    for (let c = 0; c < 4; c++) {
      const p = railProf[c];
      railV[rlp++] = px + rx * p.lat;
      railV[rlp++] = py + p.dy;
      railV[rlp++] = pz + rz * p.lat;
      if (p.nDir === 0) {
        railV[rlp++] = 0; railV[rlp++] = 1; railV[rlp++] = 0;
      } else {
        railV[rlp++] = rx * p.nDir; railV[rlp++] = 0.1; railV[rlp++] = rz * p.nDir;
      }
      railV[rlp++] = p.u;
      railV[rlp++] = road.s[idx];
    }
  }
  let rli = 0;
  for (let i = 0; i < n; i++) {
    const r0 = i * 4, r1 = (i + 1) * 4;
    for (let c = 0; c < 3; c++) {
      const a = r0 + c, b = r0 + c + 1, d = r1 + c, e = r1 + c + 1;
      railI[rli++] = a; railI[rli++] = b; railI[rli++] = e;
      railI[rli++] = a; railI[rli++] = e; railI[rli++] = d;
    }
  }

  // -------------------------------------------------------------------------
  // 5. Instanced Roadside Props: guardrail posts, street lamps, chevron signs
  // -------------------------------------------------------------------------
  const postStep = 2; // every ~4.1 m along right guardrail
  const postCount = Math.floor(n / postStep);
  const postMats = new Float32Array(postCount * 16);
  for (let k = 0; k < postCount; k++) {
    const idx = k * postStep;
    writeBasisMat(
      postMats, k * 16,
      road.px[idx] + road.rx[idx] * (railLat + 0.12),
      road.py[idx] + 0.36,
      road.pz[idx] + road.rz[idx] * (railLat + 0.12),
      road.rx[idx], 0, road.rz[idx],
      0, 1, 0,
      -road.tx[idx], -road.ty[idx], -road.tz[idx],
      0.11, 0.88, 0.11
    );
  }

  // Street lamp poles spaced every ~44 m along the left concrete seawall
  const lampInterval = Math.max(18, Math.round(n / 30));
  /** @type {number[]} */
  const lampList = [];
  for (let i = 4; i < n; i += lampInterval) {
    lampList.push(i);
  }
  const lampMats = new Float32Array(lampList.length * 16);
  for (let k = 0; k < lampList.length; k++) {
    const idx = lampList[k];
    writeBasisMat(
      lampMats, k * 16,
      road.px[idx] - road.rx[idx] * (ROAD_HALF_WIDTH + 1.1),
      road.py[idx] + 1.05,
      road.pz[idx] - road.rz[idx] * (ROAD_HALF_WIDTH + 1.1),
      road.rx[idx], 0, road.rz[idx],
      0, 1, 0,
      -road.tx[idx], 0, -road.tz[idx],
      1, 1, 1
    );
  }

  // Yellow-black chevron curve warning signs placed automatically where horizontal curvature bends
  /** @type {number[]} */
  const chevronList = [];
  for (let i = 0; i < n; i += 7) {
    const curv = Math.abs(road.getCurvatureAt(i));
    if (curv > 0.0045) {
      chevronList.push(i);
    }
  }
  const chevronMats = new Float32Array(chevronList.length * 16);
  for (let k = 0; k < chevronList.length; k++) {
    const idx = chevronList[k];
    // Mount face slightly angled toward approaching drivers (-tangent)
    writeBasisMat(
      chevronMats, k * 16,
      road.px[idx] + road.rx[idx] * (railLat + 0.52),
      road.py[idx] + 1.48,
      road.pz[idx] + road.rz[idx] * (railLat + 0.52),
      road.rx[idx], 0, road.rz[idx],
      0, 1, 0,
      -road.tx[idx], 0, -road.tz[idx],
      1, 1, 1
    );
  }

  return {
    foam: { vertices: foamVerts, indices: foamIdx },
    terrain: { vertices: terrainV, indices: terrainI },
    rail: { vertices: railV, indices: railI },
    postMats,
    postCount,
    lampMats,
    lampCount: lampList.length,
    chevronMats,
    chevronCount: chevronList.length,
    foliageData: new Float32Array(foliageData),
    foliageCount: foliageData.length / 8,
  };
}
