// @ts-check
/**
 * Closed-loop curved & hilly 3D road spline (Catmull-Rom, arc-length resampled).
 * Exposes a watertight cross-section builder for any sample slice [start..end] so
 * modular chunk streaming produces zero gaps or unlit black voids between road,
 * left concrete seawall, right curb, gravel/dirt shoulder, and coastal cliffs.
 */

export const ROAD_HALF_WIDTH = 7.0;     // 14 m asphalt (3 lanes + edge margin)
export const SHOULDER_WIDTH = 1.6;      // concrete curb edge width
export const BARRIER_HALF_WIDTH = 8.15; // outer guardrail reference
export const ROAD_SKIRT_DROP = 3.5;

const CONTROL_POINTS = [
  [0, 1.5, 45],       // approach to start/finish
  [0, 2.0, -40],      // start straight
  [10, 5.5, -135],    // gentle uphill climb
  [65, 13.0, -225],   // sweeping right crest
  [155, 17.5, -255],  // high plateau curve
  [245, 12.0, -205],  // sweeping downhill right
  [280, 5.0, -105],   // fast sweeping valley curve
  [260, 4.0, 15],     // low bend
  [215, 10.5, 125],   // climbing back sweep
  [140, 21.0, 200],   // tall hill crest
  [50, 15.0, 222],    // crest descent
  [-32, 8.0, 192],    // wide sweeping final bend
  [-62, 3.4, 122],    // smooth straightening into start/finish
];

function evalCatmullRom(pts, t, out3) {
  const n = pts.length;
  const wrapped = ((t % n) + n) % n;
  const i1 = Math.floor(wrapped);
  const f = wrapped - i1;
  const p0 = pts[(i1 - 1 + n) % n];
  const p1 = pts[i1];
  const p2 = pts[(i1 + 1) % n];
  const p3 = pts[(i1 + 2) % n];
  const f2 = f * f;
  const f3 = f2 * f;

  for (let c = 0; c < 3; c++) {
    out3[c] = 0.5 * (
      (2 * p1[c]) +
      (-p0[c] + p2[c]) * f +
      (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * f2 +
      (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * f3
    );
  }
}

export class RoadSpline {
  constructor(sampleCount = 640) {
    this.sampleCount = sampleCount;
    const denseCount = 2560;
    const tmp = new Float64Array(3);

    const dx = new Float64Array(denseCount + 1);
    const dy = new Float64Array(denseCount + 1);
    const dz = new Float64Array(denseCount + 1);
    const arc = new Float64Array(denseCount + 1);

    for (let i = 0; i <= denseCount; i++) {
      const t = (i / denseCount) * CONTROL_POINTS.length;
      evalCatmullRom(CONTROL_POINTS, t, tmp);
      dx[i] = tmp[0]; dy[i] = tmp[1]; dz[i] = tmp[2];
      if (i > 0) {
        arc[i] = arc[i - 1] + Math.hypot(dx[i] - dx[i - 1], dy[i] - dy[i - 1], dz[i] - dz[i - 1]);
      }
    }
    this.totalLength = arc[denseCount];

    this.px = new Float32Array(sampleCount);
    this.py = new Float32Array(sampleCount);
    this.pz = new Float32Array(sampleCount);
    this.tx = new Float32Array(sampleCount);
    this.ty = new Float32Array(sampleCount);
    this.tz = new Float32Array(sampleCount);
    this.rx = new Float32Array(sampleCount);
    this.ry = new Float32Array(sampleCount);
    this.rz = new Float32Array(sampleCount);
    this.ux = new Float32Array(sampleCount);
    this.uy = new Float32Array(sampleCount);
    this.uz = new Float32Array(sampleCount);
    this.s = new Float32Array(sampleCount);

    let cursor = 0;
    for (let i = 0; i < sampleCount; i++) {
      const targetS = (i / sampleCount) * this.totalLength;
      this.s[i] = targetS;
      while (cursor < denseCount - 1 && arc[cursor + 1] < targetS) cursor++;
      const segLen = Math.max(arc[cursor + 1] - arc[cursor], 1e-6);
      const u = (targetS - arc[cursor]) / segLen;
      this.px[i] = dx[cursor] + (dx[cursor + 1] - dx[cursor]) * u;
      this.py[i] = dy[cursor] + (dy[cursor + 1] - dy[cursor]) * u;
      this.pz[i] = dz[cursor] + (dz[cursor + 1] - dz[cursor]) * u;
    }

    for (let i = 0; i < sampleCount; i++) {
      const prev = (i - 1 + sampleCount) % sampleCount;
      const next = (i + 1) % sampleCount;
      let fx = this.px[next] - this.px[prev];
      let fy = this.py[next] - this.py[prev];
      let fz = this.pz[next] - this.pz[prev];
      const flen = Math.hypot(fx, fy, fz) || 1;
      fx /= flen; fy /= flen; fz /= flen;
      this.tx[i] = fx; this.ty[i] = fy; this.tz[i] = fz;

      let rx = -fz, rz = fx;
      const rlen = Math.hypot(rx, rz) || 1;
      rx /= rlen; rz /= rlen;
      this.rx[i] = rx; this.ry[i] = 0; this.rz[i] = rz;

      this.ux[i] = this.ry[i] * fz - rz * fy;
      this.uy[i] = rz * fx - rx * fz;
      this.uz[i] = rx * fy - this.ry[i] * fx;
    }

    this.startIndex = 0;
    let bestD = Infinity;
    for (let i = 0; i < sampleCount; i++) {
      const d = this.px[i] * this.px[i] + this.pz[i] * this.pz[i];
      if (d < bestD && this.tz[i] < -0.5) {
        bestD = d;
        this.startIndex = i;
      }
    }
    this.startS = this.s[this.startIndex];
  }

  getStartPose() {
    const i = this.startIndex;
    return {
      x: this.px[i],
      y: this.py[i],
      z: this.pz[i],
      yaw: Math.atan2(-this.tx[i], -this.tz[i]),
      pitch: Math.asin(Math.max(-0.5, Math.min(0.5, this.ty[i]))),
      index: i,
    };
  }

  sampleAtXZ(x, z, hintIndex, out) {
    const n = this.sampleCount;
    let bestIdx = ((hintIndex % n) + n) % n;
    let bestDistSq = Infinity;
    const win = 26;
    for (let off = -win; off <= win; off++) {
      const idx = (bestIdx + off + n) % n;
      const dx = x - this.px[idx], dz = z - this.pz[idx];
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) { bestDistSq = d2; out.index = idx; }
    }
    if (bestDistSq > 400) {
      for (let idx = 0; idx < n; idx++) {
        const dx = x - this.px[idx], dz = z - this.pz[idx];
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) { bestDistSq = d2; out.index = idx; }
      }
    }

    const i0 = out.index;
    const iPrev = (i0 - 1 + n) % n;
    const iNext = (i0 + 1) % n;
    let a = i0, b = iNext;
    const segAx = this.px[iNext] - this.px[i0], segAz = this.pz[iNext] - this.pz[i0];
    const dotNext = (x - this.px[i0]) * segAx + (z - this.pz[i0]) * segAz;
    let t = 0;
    if (dotNext >= 0) {
      t = Math.min(1, Math.max(0, dotNext / (segAx * segAx + segAz * segAz || 1e-6)));
    } else {
      a = iPrev; b = i0;
      const segBx = this.px[i0] - this.px[iPrev], segBz = this.pz[i0] - this.pz[iPrev];
      t = Math.min(1, Math.max(0, ((x - this.px[iPrev]) * segBx + (z - this.pz[iPrev]) * segBz) / (segBx * segBx + segBz * segBz || 1e-6)));
    }

    const cx = this.px[a] + (this.px[b] - this.px[a]) * t;
    const cy = this.py[a] + (this.py[b] - this.py[a]) * t;
    const cz = this.pz[a] + (this.pz[b] - this.pz[a]) * t;

    let rx = this.rx[a] + (this.rx[b] - this.rx[a]) * t;
    let rz = this.rz[a] + (this.rz[b] - this.rz[a]) * t;
    const rLen = Math.hypot(rx, rz) || 1;
    rx /= rLen; rz /= rLen;

    let nx = this.ux[a] + (this.ux[b] - this.ux[a]) * t;
    let ny = this.uy[a] + (this.uy[b] - this.uy[a]) * t;
    let nz = this.uz[a] + (this.uz[b] - this.uz[a]) * t;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen; ny /= nLen; nz /= nLen;

    let tx = this.tx[a] + (this.tx[b] - this.tx[a]) * t;
    let ty = this.ty[a] + (this.ty[b] - this.ty[a]) * t;
    let tz = this.tz[a] + (this.tz[b] - this.tz[a]) * t;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen; ty /= tLen; tz /= tLen;

    out.height = cy;
    out.lateral = (x - cx) * rx + (z - cz) * rz;
    out.s = this.s[a] + ((b > a ? this.s[b] : this.totalLength) - this.s[a]) * t;
    out.nx = nx; out.ny = ny; out.nz = nz;
    out.tx = tx; out.ty = ty; out.tz = tz;
    out.rx = rx; out.rz = rz;
    return out;
  }

  getCurvatureAt(i) {
    const n = this.sampleCount;
    const prev = (i - 2 + n) % n;
    const next = (i + 2) % n;
    const a1 = Math.atan2(this.tx[prev], -this.tz[prev]);
    const a2 = Math.atan2(this.tx[next], -this.tz[next]);
    let d = a2 - a1;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    const ds = Math.hypot(this.px[next] - this.px[prev], this.pz[next] - this.pz[prev]) || 1;
    return d / ds;
  }

  /**
   * Build watertight road ribbon mesh for a chunk range [startIdx..endIdx] (inclusive).
   * Includes: left seawall skirt deep into ocean (-2.5 m), beveled Jersey concrete barrier,
   * flat weathered asphalt deck, right concrete curb edge, wide gravel/dirt shoulder bed
   * extending seamlessly UNDER the right cliff foot (+10.8 m), and deep right retaining skirt (-4.5 m).
   * Encodes material via uv.x:
   *   uv.x < -8.6: weathered concrete seawall
   *   -7.0 <= uv.x <= +7.0: road asphalt
   *   +7.0 < uv.x <= +8.0: concrete curb lip
   *   uv.x > +8.0: gravel/dirt shoulder & right base apron (ZERO black void!)
   *
   * @param {number} startIdx
   * @param {number} endIdx - exclusive end (we add 1 ring to stitch seamlessly)
   * @param {number} step - 1 for high LOD, 4 for low LOD
   */
  buildSliceMesh(startIdx, endIdx, step = 1) {
    const n = this.sampleCount;
    /** @type {number[]} */
    const sampleIndices = [];
    for (let i = startIdx; i < endIdx; i += step) {
      sampleIndices.push(i);
    }
    sampleIndices.push(endIdx); // exact overlap ring at chunk seam (wraps via % n)

    // 12-vertex watertight cross-section per ring
    // (duplicated UV transition rings prevent material bleeding across concrete/asphalt/gravel)
    const offsets = [
      { lat: -9.15, absY: -2.6, dy: 0, uvX: -9.8, nMode: -1 },   // 0: deep ocean skirt
      { lat: -8.60, absY: null, dy: 1.12, uvX: -9.4, nMode: -1 },// 1: seawall outer top
      { lat: -7.72, absY: null, dy: 1.12, uvX: -9.1, nMode: 0 }, // 2: seawall inner top
      { lat: -7.42, absY: null, dy: 0.34, uvX: -8.9, nMode: 1 }, // 3: seawall bevel slope
      { lat: -7.18, absY: null, dy: 0.01, uvX: -8.7, nMode: 0 }, // 4: seawall concrete gutter
      { lat: -ROAD_HALF_WIDTH, absY: null, dy: 0.0, uvX: -ROAD_HALF_WIDTH, nMode: 0 }, // 5: asphalt left
      { lat: 0.0, absY: null, dy: 0.0, uvX: 0.0, nMode: 0 },                           // 6: asphalt center
      { lat: ROAD_HALF_WIDTH, absY: null, dy: 0.0, uvX: ROAD_HALF_WIDTH, nMode: 0 },   // 7: asphalt right
      { lat: 7.55, absY: null, dy: 0.05, uvX: 7.65, nMode: 0 },                        // 8: concrete curb lip
      { lat: 8.65, absY: null, dy: 0.03, uvX: 8.65, nMode: 0 },                        // 9: gravel/dirt shoulder
      { lat: 11.2, absY: null, dy: -0.05, uvX: 11.2, nMode: 0 },                       // 10: tucked under cliff foot
      { lat: 11.2, absY: null, dy: -4.8, uvX: 11.5, nMode: 2 },                        // 11: deep right skirt
    ];

    const cols = offsets.length;
    const rings = sampleIndices.length;
    const verts = new Float32Array(rings * cols * 8);
    const indices = new Uint32Array((rings - 1) * (cols - 1) * 6);

    let vPtr = 0;
    for (let r = 0; r < rings; r++) {
      const rawI = sampleIndices[r];
      const idx = rawI % n;
      const sVal = rawI >= n ? this.totalLength + (rawI - n) * (this.totalLength / n) : this.s[idx];
      const px = this.px[idx], py = this.py[idx], pz = this.pz[idx];
      const rx = this.rx[idx], rz = this.rz[idx];
      const ux = this.ux[idx], uy = this.uy[idx], uz = this.uz[idx];

      for (let c = 0; c < cols; c++) {
        const o = offsets[c];
        verts[vPtr++] = px + rx * o.lat;
        verts[vPtr++] = o.absY !== null ? o.absY : py + o.dy;
        verts[vPtr++] = pz + rz * o.lat;

        if (o.nMode === -1) {
          verts[vPtr++] = -rx; verts[vPtr++] = 0.08; verts[vPtr++] = -rz;
        } else if (o.nMode === 1) {
          verts[vPtr++] = rx * 0.94; verts[vPtr++] = 0.34; verts[vPtr++] = rz * 0.94;
        } else if (o.nMode === 2) {
          verts[vPtr++] = rx; verts[vPtr++] = 0.08; verts[vPtr++] = rz;
        } else {
          verts[vPtr++] = ux; verts[vPtr++] = uy; verts[vPtr++] = uz;
        }

        verts[vPtr++] = o.uvX;
        verts[vPtr++] = sVal;
      }
    }

    let iPtr = 0;
    for (let r = 0; r < rings - 1; r++) {
      const r0 = r * cols;
      const r1 = (r + 1) * cols;
      for (let c = 0; c < cols - 1; c++) {
        const a = r0 + c;
        const b = r0 + c + 1;
        const d = r1 + c;
        const e = r1 + c + 1;
        indices[iPtr++] = a;
        indices[iPtr++] = b;
        indices[iPtr++] = e;
        indices[iPtr++] = a;
        indices[iPtr++] = e;
        indices[iPtr++] = d;
      }
    }

    return { vertices: verts, indices };
  }

  buildMesh() {
    const full = this.buildSliceMesh(0, this.sampleCount, 1);
    return {
      ...full,
      halfWidth: ROAD_HALF_WIDTH,
      shoulderWidth: SHOULDER_WIDTH,
      loopLength: this.totalLength,
      startS: this.startS,
    };
  }
}
