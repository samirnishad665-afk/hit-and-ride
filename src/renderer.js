// @ts-check
import {
  SKY_VERT, SKY_FRAG,
  ROAD_VERT, ROAD_FRAG,
  OCEAN_VERT, OCEAN_FRAG,
  FOAM_VERT, FOAM_FRAG,
  TERRAIN_VERT, TERRAIN_FRAG,
  PROP_VERT, PROP_FRAG,
  STATIC_RAIL_VERT,
  FOLIAGE_VERT, FOLIAGE_FRAG,
  CAR_VERT, CAR_FRAG,
  GLB_CAR_VERT, GLB_CAR_FRAG,
  SHADOW_VERT, SHADOW_FRAG,
  SHADOW_DEPTH_VERT, SHADOW_DEPTH_FRAG,
  PCF_SHADOW_VERT, PCF_SHADOW_FRAG,
  SPARK_VERT, SPARK_FRAG,
} from './shaders.js';
import { createFoliageAtlasTexture } from './foliage.js';
import { createCoastalTextures } from './textures.js';
import { loadPbrTextures } from './pbrLoader.js';
import { loadGlbCar } from './glbLoader.js';
import { buildBoulderGeometry, extractFrustumPlanes, sphereInFrustum } from './chunks.js';
import { mat4Create, mat4Multiply, mat4FromYXZ, mat4ChildWheel, mat4Ortho, mat4LookAt } from './math.js';

const MAX_SPARKS = 16;
const NEAR_CHUNK_DIST = 165;
const FAR_CHUNK_DIST = 780;
const SHADOW_MAP_SIZE = 1024;

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  if (!s) throw new Error('Failed to create WebGL2 shader');
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s) || 'Unknown shader compile error';
    gl.deleteShader(s);
    throw new Error(`Shader compile failed:\n${log}`);
  }
  return s;
}

function createProgram(gl, vertSrc, fragSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const p = gl.createProgram();
  if (!p) throw new Error('Failed to create WebGL2 program');
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(p) || 'Unknown program link error';
    gl.deleteProgram(p);
    throw new Error(`Program link failed:\n${log}`);
  }
  return p;
}

function mat4Invert(out, m) {
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];

  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;

  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-12) return false;
  det = 1.0 / det;

  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det; out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det; out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det; out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det; out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det; out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det; out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det; out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det; out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return true;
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
  const corners = [[-0.5, -0.5, 0, 0], [0.5, -0.5, 1, 0], [0.5, 0.5, 1, 1], [-0.5, 0.5, 0, 1]];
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

function buildBoxGeometry() { const v = [], idx = []; appendBox(v, idx, 0, 0, 0, 1, 1, 1); return { vertices: new Float32Array(v), indices: new Uint16Array(idx) }; }
function buildLampGeometry() {
  const v = [], idx = [];
  appendBox(v, idx, 0, 3.8, 0, 0.16, 7.6, 0.16);
  appendBox(v, idx, 0.72, 7.55, 0, 1.55, 0.12, 0.12);
  appendBox(v, idx, 1.52, 7.48, 0, 0.56, 0.10, 0.28);
  return { vertices: new Float32Array(v), indices: new Uint16Array(idx) };
}
function buildChevronGeometry() {
  const v = [], idx = [];
  v.push(-0.52, -0.44, 0.03, 0, 0, 1, 0, 0, 0.52, -0.44, 0.03, 0, 0, 1, 1, 0, 0.52, 0.44, 0.03, 0, 0, 1, 1, 1, -0.52, 0.44, 0.03, 0, 0, 1, 0, 1);
  idx.push(0, 1, 2, 0, 2, 3);
  appendBox(v, idx, 0, 0, -0.02, 1.04, 0.88, 0.08);
  return { vertices: new Float32Array(v), indices: new Uint16Array(idx) };
}
function buildCoupeBodyGeometry(w, h, l) {
  const v = [], idx = [];
  appendBox(v, idx, 0, -0.02, 0, w, h * 0.78, l);
  appendBox(v, idx, 0, -h * 0.25, l * 0.01, w * 1.04, h * 0.24, l * 0.96);
  appendBox(v, idx, -w * 0.30, h * 0.44, l * 0.41, 0.08, 0.20, 0.16);
  appendBox(v, idx, w * 0.30, h * 0.44, l * 0.41, 0.08, 0.20, 0.16);
  appendBox(v, idx, 0, h * 0.55, l * 0.42, w * 0.90, 0.06, 0.26);
  return { vertices: new Float32Array(v), indices: new Uint16Array(idx) };
}
function buildCoupeCabinGeometry(w, h, l) {
  const v = [], idx = [];
  const bw = w * 0.43, tw = w * 0.34, bz0 = -l * 0.16, bz1 = l * 0.28, tz0 = -l * 0.02, tz1 = l * 0.18, y0 = h * 0.36, y1 = h * 0.88;
  const pts = [[-bw, y0, bz1], [bw, y0, bz1], [bw, y0, bz0], [-bw, y0, bz0], [-tw, y1, tz1], [tw, y1, tz1], [tw, y1, tz0], [-tw, y1, tz0]];
  for (const [i0, i1, i2, i3] of [[0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7], [4, 5, 6, 7]]) {
    const a = pts[i0], b = pts[i1], c = pts[i2], d = pts[i3];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const base = v.length / 8;
    v.push(a[0], a[1], a[2], nx, ny, nz, 0, 0, b[0], b[1], b[2], nx, ny, nz, 1, 0, c[0], c[1], c[2], nx, ny, nz, 1, 1, d[0], d[1], d[2], nx, ny, nz, 0, 1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { vertices: new Float32Array(v), indices: new Uint16Array(idx) };
}
function buildLightPairGeometry(w, h, l, isFront) {
  const v = [], idx = [];
  const z = isFront ? (-l * 0.5 - 0.015) : (l * 0.5 + 0.015);
  const offX = w * 0.33, y = h * 0.11;
  const sw = isFront ? 0.38 : 0.44, sh = isFront ? 0.11 : 0.13;
  appendBox(v, idx, -offX, y, z, sw, sh, 0.04);
  appendBox(v, idx, offX, y, z, sw, sh, 0.04);
  return { vertices: new Float32Array(v), indices: new Uint16Array(idx) };
}
function buildWheelSlabGeometry(r, w, sides = 12) {
  const v = [], idx = [];
  const hw = w * 0.5;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2;
    const y0 = Math.sin(a0) * r, z0 = Math.cos(a0) * r, y1 = Math.sin(a1) * r, z1 = Math.cos(a1) * r;
    const mid = (a0 + a1) * 0.5, ny = Math.sin(mid), nz = Math.cos(mid), b = v.length / 8;
    v.push(-hw, y0, z0, 0, ny, nz, 0, 0, hw, y0, z0, 0, ny, nz, 1, 0, hw, y1, z1, 0, ny, nz, 1, 1, -hw, y1, z1, 0, ny, nz, 0, 1);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  for (const side of [-1, 1]) {
    const cx = side * hw, centerIdx = v.length / 8;
    v.push(cx, 0, 0, side, 0, 0, 0.5, 0.5);
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      v.push(cx, Math.sin(a) * r, Math.cos(a) * r, side, 0, 0, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
    }
    for (let i = 0; i < sides; i++) {
      if (side > 0) idx.push(centerIdx, centerIdx + 2 + i, centerIdx + 1 + i);
      else idx.push(centerIdx, centerIdx + 1 + i, centerIdx + 2 + i);
    }
  }
  return { vertices: new Float32Array(v), indices: new Uint16Array(idx) };
}

function uploadPNU(gl, vertices, indices) {
  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  const ebo = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
  gl.bindVertexArray(null);
  return { vao, vbo, ebo, count: indices.length, type: indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT };
}

/** Create an instanced VAO sharing a base static mesh VBO/EBO with its own per-chunk instance buffer. */
function makeInstancedVao(gl, baseGpu, matrices) {
  if (!matrices || matrices.length === 0) return null;
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, baseGpu.vbo);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, baseGpu.ebo);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);

  const instVbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
  gl.bufferData(gl.ARRAY_BUFFER, matrices, gl.STATIC_DRAW);
  for (let c = 0; c < 4; c++) {
    const loc = 3 + c;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 64, c * 16);
    gl.vertexAttribDivisor(loc, 1);
  }
  gl.bindVertexArray(null);
  return vao;
}

function makeFoliageVao(gl, cardVbo, instData) {
  if (!instData || instData.length === 0) return null;
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, cardVbo);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

  const instVbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
  gl.bufferData(gl.ARRAY_BUFFER, instData, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(1, 1);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(2, 1);
  gl.bindVertexArray(null);
  return vao;
}

/** Merge multiple interleaved pos(3)+norm(3)+uv(2) meshes into 1 static draw call (zero chunk seams!). */
function mergePNUGeos(geos) {
  let totalV = 0;
  let totalI = 0;
  for (const g of geos) { totalV += g.vertices.length; totalI += g.indices.length; }
  const verts = new Float32Array(totalV);
  const idx = new Uint32Array(totalI);
  let vp = 0, ip = 0, baseVert = 0;
  for (const g of geos) {
    verts.set(g.vertices, vp);
    const srcI = g.indices;
    for (let k = 0; k < srcI.length; k++) idx[ip++] = srcI[k] + baseVert;
    baseVert += g.vertices.length / 8;
    vp += g.vertices.length;
  }
  return { vertices: verts, indices: idx };
}

export class Renderer {
  constructor(canvas, worldData, roadMeta, carDims) {
    this.canvas = canvas;
    this.worldData = worldData;
    this.roadMeta = roadMeta;
    this.carDims = carDims;

    this.viewProj = mat4Create();
    this.invViewProj = mat4Create();
    this.frustum = new Float32Array(24);
    this.chassisMat = mat4Create();
    this.glbBodyMat = mat4Create();
    this.wheelMat = mat4Create();
    this.glbWheelMat = mat4Create();
    this.shadowMat = mat4Create();
    this.tmpMat = mat4Create();
    this.lightView = mat4Create();
    this.lightProj = mat4Create();
    this.lightVP = mat4Create();
    this.camRight = new Float32Array(3);
    this.camUp = new Float32Array(3);
    this.viewportW = 1280;
    this.viewportH = 720;

    this.sparkData = new Float32Array(MAX_SPARKS * 8);
    this.sparkAlive = 0;

    const sl = Math.hypot(-0.66, 0.58, -0.47);
    this.sunDir = new Float32Array([-0.66 / sl, 0.58 / sl, -0.47 / sl]);
    this.fogColor = new Float32Array([0.32, 0.54, 0.78]);

    this.resScale = 1.0;
    this.resLabel = 'MED';
    this.drawCalls = 0;
    this.chunkStats = { near: 0, mid: 0, culled: 0 };
    this.pbrReady = false;
    this.pbrCount = 0;
    this.glbCar = null;
    this.glbStatus = 'loading';
    this.glbError = '';
    this.pcfShadowSupported = false;
    this.useShadowFbo = false;
    this.shadowMode = 'contact';
    this.gl = null;

    this.initGL();
  }

  /** @param {'LOW' | 'MED' | 'HIGH' | 'ULTRA'} mode */
  setResolutionMode(mode) {
    if (mode === 'LOW') this.resScale = 0.75;
    else if (mode === 'MED') this.resScale = 0.85;
    else if (mode === 'HIGH') this.resScale = 1.0;
    else this.resScale = 1.25;
    this.resLabel = mode;
    this.useShadowFbo = mode === 'ULTRA' && this.pcfShadowSupported;
    this.shadowMode = this.useShadowFbo ? 'pcf' : 'contact';
    if (this.pbr && this.pbr.setAnisotropy) {
      this.pbr.setAnisotropy(mode === 'LOW' ? 1 : mode === 'MED' ? 2 : 4);
    }
  }

  spawnBashSparks(x, y, z, yaw, side, forwardSpeed) {
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const bx = x + rx * side * (this.carDims.chassisWidth * 0.56);
    const bz = z + rz * side * (this.carDims.chassisWidth * 0.56);
    const by = y - 0.08;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const b = i * 8;
      const spreadZ = ((i / MAX_SPARKS) - 0.5) * 2.2;
      const outV = side * (3.5 + (i % 4) * 1.4);
      const upV = 1.2 + ((i * 7) % 5) * 0.55;
      const backV = forwardSpeed * 0.55 - 2.5 - (i % 3) * 1.4;
      this.sparkData[b] = bx + fx * spreadZ;
      this.sparkData[b + 1] = by + ((i % 3) - 1) * 0.08;
      this.sparkData[b + 2] = bz + fz * spreadZ;
      this.sparkData[b + 3] = 0.75 + (i % 4) * 0.08;
      this.sparkData[b + 4] = rx * outV + fx * backV;
      this.sparkData[b + 5] = upV;
      this.sparkData[b + 6] = rz * outV + fz * backV;
      this.sparkData[b + 7] = 0.14 + (i % 3) * 0.05;
    }
    this.sparkAlive = MAX_SPARKS;
  }

  _stepSparks(dt) {
    if (this.sparkAlive <= 0) return;
    let alive = 0;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const b = i * 8;
      let life = this.sparkData[b + 3];
      if (life <= 0) continue;
      life -= dt * 3.1;
      if (life <= 0) { this.sparkData[b + 3] = 0; continue; }
      this.sparkData[b + 3] = life;
      this.sparkData[b] += this.sparkData[b + 4] * dt;
      this.sparkData[b + 1] += this.sparkData[b + 5] * dt;
      this.sparkData[b + 2] += this.sparkData[b + 6] * dt;
      this.sparkData[b + 5] -= 11.5 * dt;
      alive++;
    }
    this.sparkAlive = alive;
  }

  initGL() {
    const gl = this.canvas.getContext('webgl2', {
      antialias: true, alpha: false, depth: true, stencil: false, powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is not supported on this browser/device.');
    this.gl = gl;

    // Lightweight procedural cloud/wave/foliage textures + non-blocking 1K CC0 PBR JPG loader
    this.procTex = createCoastalTextures(gl);
    this.foliageTex = createFoliageAtlasTexture(gl);
    const { pbr, ready } = loadPbrTextures(gl, (done) => { this.pbrCount = done; });
    this.pbr = pbr;
    ready.then(() => {
      this.pbrReady = true;
      this.pbr.setAnisotropy(this.resLabel === 'LOW' ? 1 : this.resLabel === 'MED' ? 2 : 4);
    });

    // Programs + one-time static uniform setup
    this.skyProg = createProgram(gl, SKY_VERT, SKY_FRAG);
    this.skyU = { invVP: gl.getUniformLocation(this.skyProg, 'uInvViewProj'), time: gl.getUniformLocation(this.skyProg, 'uTime') };
    gl.useProgram(this.skyProg);
    gl.uniform3fv(gl.getUniformLocation(this.skyProg, 'uSunDir'), this.sunDir);
    gl.uniform3fv(gl.getUniformLocation(this.skyProg, 'uFogColor'), this.fogColor);
    gl.uniform1i(gl.getUniformLocation(this.skyProg, 'uCloudTex'), 0);
    this.skyVao = gl.createVertexArray();

    this.roadProg = createProgram(gl, ROAD_VERT, ROAD_FRAG);
    this.roadU = { vp: gl.getUniformLocation(this.roadProg, 'uViewProj'), camPos: gl.getUniformLocation(this.roadProg, 'uCamPos') };
    gl.useProgram(this.roadProg);
    gl.uniform3fv(gl.getUniformLocation(this.roadProg, 'uSunDir'), this.sunDir);
    gl.uniform3fv(gl.getUniformLocation(this.roadProg, 'uFogColor'), this.fogColor);
    gl.uniform1f(gl.getUniformLocation(this.roadProg, 'uLoopLength'), this.roadMeta.loopLength);
    gl.uniform1f(gl.getUniformLocation(this.roadProg, 'uStartS'), this.roadMeta.startS);
    gl.uniform1i(gl.getUniformLocation(this.roadProg, 'uAsphaltDiff'), 0);
    gl.uniform1i(gl.getUniformLocation(this.roadProg, 'uAsphaltNor'), 1);
    gl.uniform1i(gl.getUniformLocation(this.roadProg, 'uAsphaltRough'), 2);
    gl.uniform1i(gl.getUniformLocation(this.roadProg, 'uConcreteDiff'), 3);
    gl.uniform1i(gl.getUniformLocation(this.roadProg, 'uConcreteNor'), 4);
    gl.uniform1i(gl.getUniformLocation(this.roadProg, 'uConcreteRough'), 5);
    gl.uniform1i(gl.getUniformLocation(this.roadProg, 'uRockDiff'), 6);

    this.oceanProg = createProgram(gl, OCEAN_VERT, OCEAN_FRAG);
    this.oceanU = { vp: gl.getUniformLocation(this.oceanProg, 'uViewProj'), camPos: gl.getUniformLocation(this.oceanProg, 'uCamPos'), time: gl.getUniformLocation(this.oceanProg, 'uTime') };
    gl.useProgram(this.oceanProg);
    gl.uniform3fv(gl.getUniformLocation(this.oceanProg, 'uSunDir'), this.sunDir);
    gl.uniform3fv(gl.getUniformLocation(this.oceanProg, 'uFogColor'), this.fogColor);
    gl.uniform1i(gl.getUniformLocation(this.oceanProg, 'uWaveTex'), 0);

    this.foamProg = createProgram(gl, FOAM_VERT, FOAM_FRAG);
    this.foamU = { vp: gl.getUniformLocation(this.foamProg, 'uViewProj'), camPos: gl.getUniformLocation(this.foamProg, 'uCamPos'), time: gl.getUniformLocation(this.foamProg, 'uTime') };
    gl.useProgram(this.foamProg);
    gl.uniform3fv(gl.getUniformLocation(this.foamProg, 'uFogColor'), this.fogColor);
    gl.uniform1i(gl.getUniformLocation(this.foamProg, 'uWaveTex'), 0);

    this.terrainProg = createProgram(gl, TERRAIN_VERT, TERRAIN_FRAG);
    this.terrainU = { vp: gl.getUniformLocation(this.terrainProg, 'uViewProj'), camPos: gl.getUniformLocation(this.terrainProg, 'uCamPos') };
    gl.useProgram(this.terrainProg);
    gl.uniform3fv(gl.getUniformLocation(this.terrainProg, 'uSunDir'), this.sunDir);
    gl.uniform3fv(gl.getUniformLocation(this.terrainProg, 'uFogColor'), this.fogColor);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, 'uRockDiff'), 0);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, 'uRockNor'), 1);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, 'uRockRough'), 2);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, 'uGrassDiff'), 3);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, 'uGrassNor'), 4);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, 'uGrassRough'), 5);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, 'uCloudTex'), 6);

    this.propProg = createProgram(gl, PROP_VERT, PROP_FRAG);
    this.propU = { vp: gl.getUniformLocation(this.propProg, 'uViewProj'), camPos: gl.getUniformLocation(this.propProg, 'uCamPos'), color: gl.getUniformLocation(this.propProg, 'uColor'), mode: gl.getUniformLocation(this.propProg, 'uMode') };
    gl.useProgram(this.propProg);
    gl.uniform3fv(gl.getUniformLocation(this.propProg, 'uSunDir'), this.sunDir);
    gl.uniform3fv(gl.getUniformLocation(this.propProg, 'uFogColor'), this.fogColor);
    gl.uniform1i(gl.getUniformLocation(this.propProg, 'uRockDiff'), 0);
    gl.uniform1i(gl.getUniformLocation(this.propProg, 'uConcreteDiff'), 1);

    this.staticPropProg = createProgram(gl, STATIC_RAIL_VERT, PROP_FRAG);
    this.staticPropU = { vp: gl.getUniformLocation(this.staticPropProg, 'uViewProj'), camPos: gl.getUniformLocation(this.staticPropProg, 'uCamPos'), color: gl.getUniformLocation(this.staticPropProg, 'uColor'), mode: gl.getUniformLocation(this.staticPropProg, 'uMode') };
    gl.useProgram(this.staticPropProg);
    gl.uniform3fv(gl.getUniformLocation(this.staticPropProg, 'uSunDir'), this.sunDir);
    gl.uniform3fv(gl.getUniformLocation(this.staticPropProg, 'uFogColor'), this.fogColor);
    gl.uniform1i(gl.getUniformLocation(this.staticPropProg, 'uRockDiff'), 0);
    gl.uniform1i(gl.getUniformLocation(this.staticPropProg, 'uConcreteDiff'), 1);

    this.foliageProg = createProgram(gl, FOLIAGE_VERT, FOLIAGE_FRAG);
    this.foliageU = { vp: gl.getUniformLocation(this.foliageProg, 'uViewProj'), time: gl.getUniformLocation(this.foliageProg, 'uTime'), camPos: gl.getUniformLocation(this.foliageProg, 'uCamPos') };
    gl.useProgram(this.foliageProg);
    gl.uniform3fv(gl.getUniformLocation(this.foliageProg, 'uFogColor'), this.fogColor);
    gl.uniform1i(gl.getUniformLocation(this.foliageProg, 'uAtlas'), 0);

    this.carProg = createProgram(gl, CAR_VERT, CAR_FRAG);
    this.carU = {
      model: gl.getUniformLocation(this.carProg, 'uModel'), vp: gl.getUniformLocation(this.carProg, 'uViewProj'),
      color: gl.getUniformLocation(this.carProg, 'uColor'), accent: gl.getUniformLocation(this.carProg, 'uAccentColor'),
      camPos: gl.getUniformLocation(this.carProg, 'uCamPos'), spec: gl.getUniformLocation(this.carProg, 'uSpecStrength'),
      emissive: gl.getUniformLocation(this.carProg, 'uEmissive'), coat: gl.getUniformLocation(this.carProg, 'uClearcoat'),
      bashSide: gl.getUniformLocation(this.carProg, 'uBashSide'), bashRim: gl.getUniformLocation(this.carProg, 'uBashRim'),
      mode: gl.getUniformLocation(this.carProg, 'uPatternMode'),
    };
    gl.useProgram(this.carProg);
    gl.uniform3fv(gl.getUniformLocation(this.carProg, 'uSunDir'), this.sunDir);
    gl.uniform3fv(gl.getUniformLocation(this.carProg, 'uFogColor'), this.fogColor);

    // Pure-WebGL2 glTF 2.0 hypercar PBR shader + non-blocking GLB load
    this.glbCarProg = createProgram(gl, GLB_CAR_VERT, GLB_CAR_FRAG);
    this.glbU = {
      model: gl.getUniformLocation(this.glbCarProg, 'uModel'),
      vp: gl.getUniformLocation(this.glbCarProg, 'uViewProj'),
      camPos: gl.getUniformLocation(this.glbCarProg, 'uCamPos'),
      baseColorTex: gl.getUniformLocation(this.glbCarProg, 'uBaseColorTex'),
      mrTex: gl.getUniformLocation(this.glbCarProg, 'uMrTex'),
      normalTex: gl.getUniformLocation(this.glbCarProg, 'uNormalTex'),
      emissiveTex: gl.getUniformLocation(this.glbCarProg, 'uEmissiveTex'),
      baseColorFactor: gl.getUniformLocation(this.glbCarProg, 'uBaseColorFactor'),
      metallicFactor: gl.getUniformLocation(this.glbCarProg, 'uMetallicFactor'),
      roughnessFactor: gl.getUniformLocation(this.glbCarProg, 'uRoughnessFactor'),
      emissiveFactor: gl.getUniformLocation(this.glbCarProg, 'uEmissiveFactor'),
      clearcoat: gl.getUniformLocation(this.glbCarProg, 'uClearcoat'),
      clearcoatRough: gl.getUniformLocation(this.glbCarProg, 'uClearcoatRoughness'),
      normalScale: gl.getUniformLocation(this.glbCarProg, 'uNormalScale'),
      hasNormal: gl.getUniformLocation(this.glbCarProg, 'uHasNormalMap'),
      brakeBoost: gl.getUniformLocation(this.glbCarProg, 'uBrakeBoost'),
      isTailLight: gl.getUniformLocation(this.glbCarProg, 'uIsTailLight'),
      isHeadLight: gl.getUniformLocation(this.glbCarProg, 'uIsHeadLight'),
      isGlass: gl.getUniformLocation(this.glbCarProg, 'uIsGlass'),
      bashSide: gl.getUniformLocation(this.glbCarProg, 'uBashSide'),
      bashRim: gl.getUniformLocation(this.glbCarProg, 'uBashRim'),
    };
    gl.useProgram(this.glbCarProg);
    gl.uniform3fv(gl.getUniformLocation(this.glbCarProg, 'uSunDir'), this.sunDir);
    gl.uniform3fv(gl.getUniformLocation(this.glbCarProg, 'uFogColor'), this.fogColor);
    gl.uniform1i(this.glbU.baseColorTex, 0);
    gl.uniform1i(this.glbU.mrTex, 1);
    gl.uniform1i(this.glbU.normalTex, 2);
    gl.uniform1i(this.glbU.emissiveTex, 3);

    loadGlbCar(gl, './assets/models/Koenigsegg_textured.glb', 4.52)
      .then((carModel) => {
        this.glbCar = carModel;
        this.glbStatus = 'ready';
        this.glbError = '';
      })
      .catch((err) => {
        this.glbStatus = 'fallback';
        this.glbError = err instanceof Error ? err.message : String(err);
        console.warn('[Hit & Ride] GLB unavailable — using placeholder coupe fallback:', this.glbError);
      });

    // Soft projected contact shadow fallback (used when DEPTH_COMPONENT24 FBO is incomplete/unsupported on mobile GPUs)
    this.contactShadowProg = createProgram(gl, SHADOW_VERT, SHADOW_FRAG);
    this.contactU = {
      model: gl.getUniformLocation(this.contactShadowProg, 'uModel'),
      vp: gl.getUniformLocation(this.contactShadowProg, 'uViewProj'),
      alpha: gl.getUniformLocation(this.contactShadowProg, 'uAlpha'),
      offset: gl.getUniformLocation(this.contactShadowProg, 'uShadowOffset'),
    };

    // Sun-space 1024x1024 DEPTH_COMPONENT24 shadow map FBO for crisp 9-tap PCF car shadow
    this.shadowDepthProg = createProgram(gl, SHADOW_DEPTH_VERT, SHADOW_DEPTH_FRAG);
    this.shadowDepthU = {
      lightVP: gl.getUniformLocation(this.shadowDepthProg, 'uLightVP'),
      model: gl.getUniformLocation(this.shadowDepthProg, 'uModel'),
    };
    this.pcfShadowProg = createProgram(gl, PCF_SHADOW_VERT, PCF_SHADOW_FRAG);
    this.pcfU = {
      model: gl.getUniformLocation(this.pcfShadowProg, 'uModel'),
      vp: gl.getUniformLocation(this.pcfShadowProg, 'uViewProj'),
      lightVP: gl.getUniformLocation(this.pcfShadowProg, 'uLightVP'),
      alpha: gl.getUniformLocation(this.pcfShadowProg, 'uAlpha'),
      shadowMap: gl.getUniformLocation(this.pcfShadowProg, 'uShadowMap'),
    };
    gl.useProgram(this.pcfShadowProg);
    gl.uniform1i(this.pcfU.shadowMap, 0);

    const forceContact = new URLSearchParams(window.location.search).get('shadow') === 'contact';
    while (gl.getError() !== gl.NO_ERROR) { /* clear pre-existing errors before FBO probe */ }
    this.shadowTex = null;
    this.shadowFbo = null;
    this.pcfShadowSupported = false;
    this.shadowMode = 'contact';

    if (!forceContact) {
      const tex = gl.createTexture();
      const fbo = gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SHADOW_MAP_SIZE, SHADOW_MAP_SIZE, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.NONE);
      gl.bindTexture(gl.TEXTURE_2D, null);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      const glErr = gl.getError();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);

      if (status === gl.FRAMEBUFFER_COMPLETE && glErr === gl.NO_ERROR) {
        this.shadowTex = tex;
        this.shadowFbo = fbo;
        this.pcfShadowSupported = true;
        this.shadowMode = 'pcf';
      } else {
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tex);
        console.warn(`[Hit & Ride] PCF shadow FBO unavailable (status=0x${status.toString(16)}, err=0x${glErr.toString(16)}); using soft contact shadow.`);
      }
    }

    this.sparkProg = createProgram(gl, SPARK_VERT, SPARK_FRAG);
    this.sparkU = { vp: gl.getUniformLocation(this.sparkProg, 'uViewProj'), camRight: gl.getUniformLocation(this.sparkProg, 'uCamRight'), camUp: gl.getUniformLocation(this.sparkProg, 'uCamUp') };

    // Shared base prop geometries
    const boxGeo = buildBoxGeometry();
    this.postBase = uploadPNU(gl, boxGeo.vertices, boxGeo.indices);
    const lampGeo = buildLampGeometry();
    this.lampBase = uploadPNU(gl, lampGeo.vertices, lampGeo.indices);
    const chevGeo = buildChevronGeometry();
    this.chevBase = uploadPNU(gl, chevGeo.vertices, chevGeo.indices);
    const boulderGeo = buildBoulderGeometry();
    this.boulderBase = uploadPNU(gl, boulderGeo.vertices, boulderGeo.indices);

    // 3-plane crossed foliage card cluster (0, 60, 120 deg) gives lush 3D volume from every angle!
    const cardVerts = [];
    for (const ang of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
      cardVerts.push(
        -0.5, 0, ang,  0.5, 0, ang,  0.5, 1, ang,
        -0.5, 0, ang,  0.5, 1, ang, -0.5, 1, ang
      );
    }
    this.foliageCardVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.foliageCardVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(cardVerts), gl.STATIC_DRAW);

    // Keep lightweight chunk metadata for telemetry/streaming stats
    this.gpuChunks = this.worldData.chunks.map((ch) => ({
      id: ch.id,
      cx: ch.cx, cy: ch.cy, cz: ch.cz, radius: ch.radius,
      startIdx: ch.startIdx, endIdx: ch.endIdx,
    }));

    // Batch entire closed-loop road, coastal cliffs, and 3-plane crossed foliage into 1 draw call each!
    // (14k road tris + 5.8k cliff tris + 486 foliage instances = <400 KB VRAM, -21 draw calls, ZERO seams!)
    const globalRoadGeo = mergePNUGeos(this.worldData.chunks.map((ch) => ch.roadHi));
    this.globalRoadGpu = uploadPNU(gl, globalRoadGeo.vertices, globalRoadGeo.indices);
    const globalTerrainGeo = mergePNUGeos(this.worldData.chunks.map((ch) => ch.terrainHi));
    this.globalTerrainGpu = uploadPNU(gl, globalTerrainGeo.vertices, globalTerrainGeo.indices);

    let totalFoliageFloats = 0;
    let totalFoliageCount = 0;
    for (const ch of this.worldData.chunks) {
      if (ch.foliageHi && ch.foliageHiCount > 0) {
        totalFoliageFloats += ch.foliageHi.length;
        totalFoliageCount += ch.foliageHiCount;
      }
    }
    const mergedFoliage = new Float32Array(totalFoliageFloats);
    let fp = 0;
    for (const ch of this.worldData.chunks) {
      if (ch.foliageHi && ch.foliageHiCount > 0) {
        mergedFoliage.set(ch.foliageHi, fp);
        fp += ch.foliageHi.length;
      }
    }
    this.globalFoliageVao = makeFoliageVao(gl, this.foliageCardVbo, mergedFoliage);
    this.globalFoliageCount = totalFoliageCount;

    // Batched global instanced props (4 draw calls total instead of ~22 per-chunk calls!)
    const gp = this.worldData.globalProps;
    this.globalPostVao = makeInstancedVao(gl, this.postBase, gp.postMats);
    this.globalPostCount = gp.postCount;
    this.globalLampVao = makeInstancedVao(gl, this.lampBase, gp.lampMats);
    this.globalLampCount = gp.lampCount;
    this.globalChevVao = makeInstancedVao(gl, this.chevBase, gp.chevronMats);
    this.globalChevCount = gp.chevronCount;
    this.globalBoulderVao = makeInstancedVao(gl, this.boulderBase, gp.boulderMats);
    this.globalBoulderCount = gp.boulderCount;

    // Global landmarks (headland mountain + arched coastal viaduct bridge) + continuous W-beam guardrail
    this.headlandGpu = uploadPNU(gl, this.worldData.landmarks.headland.vertices, this.worldData.landmarks.headland.indices);
    this.viaductGpu = uploadPNU(gl, this.worldData.landmarks.viaduct.vertices, this.worldData.landmarks.viaduct.indices);
    this.globalRailGpu = uploadPNU(gl, this.worldData.globalRail.vertices, this.worldData.globalRail.indices);

    // Coupe placeholder (batched light pairs reduce draw calls!)
    const { chassisWidth: cw, chassisHeight: chh, chassisLength: cl, wheelRadius: wr, wheelWidth: ww } = this.carDims;
    const bodyGeo = buildCoupeBodyGeometry(cw, chh, cl);
    this.coupeBodyGpu = uploadPNU(gl, bodyGeo.vertices, bodyGeo.indices);
    const cabinGeo = buildCoupeCabinGeometry(cw, chh, cl);
    this.coupeCabinGpu = uploadPNU(gl, cabinGeo.vertices, cabinGeo.indices);
    const hlGeo = buildLightPairGeometry(cw, chh, cl, true);
    this.headlightsGpu = uploadPNU(gl, hlGeo.vertices, hlGeo.indices);
    const tlGeo = buildLightPairGeometry(cw, chh, cl, false);
    this.taillightsGpu = uploadPNU(gl, tlGeo.vertices, tlGeo.indices);
    const wheelGeo = buildWheelSlabGeometry(wr, ww, 12);
    this.wheelGpu = uploadPNU(gl, wheelGeo.vertices, wheelGeo.indices);

    // Ocean global plane
    const oSize = 2400;
    this.oceanVao = gl.createVertexArray();
    gl.bindVertexArray(this.oceanVao);
    const oVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, oVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-oSize, 0, -oSize, oSize, 0, -oSize, oSize, 0, oSize, -oSize, 0, -oSize, oSize, 0, oSize, -oSize, 0, oSize]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // Global shoreline foam ribbon
    this.foamVao = gl.createVertexArray();
    gl.bindVertexArray(this.foamVao);
    const fVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, fVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.worldData.foam.vertices, gl.STATIC_DRAW);
    const fEbo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, fEbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.worldData.foam.indices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    gl.bindVertexArray(null);
    this.foamCount = this.worldData.foam.indices.length;

    // Contact / 9-tap PCF shadow receiver quad (wide enough for long angled hypercar shadow)
    this.shadowVao = gl.createVertexArray();
    gl.bindVertexArray(this.shadowVao);
    const sVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, sVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-3.4, 0, -4.0, 0, 0, 3.4, 0, -4.0, 1, 0, 3.4, 0, 4.0, 1, 1, -3.4, 0, -4.0, 0, 0, 3.4, 0, 4.0, 1, 1, -3.4, 0, 4.0, 0, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    gl.bindVertexArray(null);

    // Instanced bash spark pool
    this.sparkVao = gl.createVertexArray();
    gl.bindVertexArray(this.sparkVao);
    const spVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, spVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.sparkInstVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sparkInstVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.sparkData, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.clearColor(0.56, 0.74, 0.89, 1.0);
  }

  resize(cssWidth, cssHeight) {
    const gl = this.gl;
    if (!gl) return { width: 1, height: 1 };
    const w = Math.max(1, Math.floor(cssWidth * this.resScale));
    const h = Math.max(1, Math.floor(cssHeight * this.resScale));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.viewportW = w;
    this.viewportH = h;
    gl.viewport(0, 0, w, h);
    return { width: w, height: h };
  }

  render(cam, car, elapsedSec, realDt = 0.016) {
    const gl = this.gl;
    if (!gl) return;
    let dc = 0;

    this._stepSparks(realDt);
    mat4Multiply(this.viewProj, cam.proj, cam.view);
    mat4Invert(this.invViewProj, this.viewProj);
    extractFrustumPlanes(this.viewProj, this.frustum);

    this.camRight[0] = cam.view[0]; this.camRight[1] = cam.view[4]; this.camRight[2] = cam.view[8];
    this.camUp[0] = cam.view[1]; this.camUp[1] = cam.view[5]; this.camUp[2] = cam.view[9];

    // Update chassis transform once for both shadow depth pass and main car pass
    mat4FromYXZ(this.chassisMat, car.x, car.y, car.z, car.yaw, car.pitch, car.roll, 1, 1, 1);

    // 0. Optional 1024x1024 sun-space car shadow depth pass (ULTRA recording mode only!)
    if (this.useShadowFbo && this.pcfShadowSupported && this.shadowFbo && this.shadowTex) {
      mat4LookAt(
        this.lightView,
        car.x + this.sunDir[0] * 14, car.y + this.sunDir[1] * 14, car.z + this.sunDir[2] * 14,
        car.x, car.y, car.z,
        0, 1, 0
      );
      mat4Ortho(this.lightProj, -4.6, 4.6, -4.6, 4.6, 2.0, 28.0);
      mat4Multiply(this.lightVP, this.lightProj, this.lightView);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
      gl.viewport(0, 0, SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.BLEND);
      gl.colorMask(false, false, false, false);
      gl.depthMask(true);
      gl.clearDepth(1.0);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(this.shadowDepthProg);
      gl.uniformMatrix4fv(this.shadowDepthU.lightVP, false, this.lightVP);

      if (this.glbCar) {
        const carBaseY = car.y - this.carDims.restRideHeight;
        mat4FromYXZ(this.chassisMat, car.x, carBaseY, car.z, car.yaw, car.pitch, car.roll, 1, 1, 1);
        mat4Multiply(this.glbBodyMat, this.chassisMat, this.glbCar.bodyAlignedMat);
        gl.uniformMatrix4fv(this.shadowDepthU.model, false, this.glbBodyMat);
        for (const p of this.glbCar.bodyPrimsOpaque) {
          gl.bindVertexArray(p.vao);
          gl.drawElements(gl.TRIANGLES, p.count, p.indexType, 0);
        }
        for (let i = 0; i < this.glbCar.wheels.length; i++) {
          const w = this.glbCar.wheels[i];
          const physW = car.wheels[i] || car.wheels[0];
          const yOff = w.restCenterY + (physW.localY - (-0.26));
          mat4ChildWheel(this.wheelMat, this.chassisMat, w.normX, yOff, w.normZ, w.steer ? car.steerAngle : 0, car.spinAngle, this.tmpMat);
          mat4Multiply(this.glbWheelMat, this.wheelMat, w.spinBasis);
          gl.uniformMatrix4fv(this.shadowDepthU.model, false, this.glbWheelMat);
          for (const p of w.prims) {
            gl.bindVertexArray(p.vao);
            gl.drawElements(gl.TRIANGLES, p.count, p.indexType, 0);
          }
        }
      } else {
        gl.uniformMatrix4fv(this.shadowDepthU.model, false, this.chassisMat);
        gl.bindVertexArray(this.coupeBodyGpu.vao);
        gl.drawElements(gl.TRIANGLES, this.coupeBodyGpu.count, this.coupeBodyGpu.type, 0);
        gl.bindVertexArray(this.coupeCabinGpu.vao);
        gl.drawElements(gl.TRIANGLES, this.coupeCabinGpu.count, this.coupeCabinGpu.type, 0);
        gl.bindVertexArray(this.wheelGpu.vao);
        for (let i = 0; i < 4; i++) {
          const w = car.wheels[i];
          mat4ChildWheel(this.wheelMat, this.chassisMat, w.lx, w.localY, w.lz, w.steer ? car.steerAngle : 0, car.spinAngle, this.tmpMat);
          gl.uniformMatrix4fv(this.shadowDepthU.model, false, this.wheelMat);
          gl.drawElements(gl.TRIANGLES, this.wheelGpu.count, this.wheelGpu.type, 0);
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.BLEND);
      gl.viewport(0, 0, this.viewportW, this.viewportH);
      gl.enable(gl.CULL_FACE);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.BLEND);
      gl.viewport(0, 0, this.viewportW, this.viewportH);
    }

    // Update chunk stats telemetry (geometry is seamlessly batched -> zero pop-in or seams!)
    const totalChunks = this.gpuChunks.length;
    const perChunk = this.worldData.perChunk || Math.floor(640 / totalChunks);
    const activeChunkId = Math.min(totalChunks - 1, Math.max(0, Math.floor((car.roadIndex || 0) / perChunk)));
    let nearCount = 0, midCount = 0, culled = 0;
    for (let i = 0; i < totalChunks; i++) {
      const ch = this.gpuChunks[i];
      let rel = (i - activeChunkId + totalChunks) % totalChunks;
      if (rel > totalChunks / 2) rel -= totalChunks;
      if (rel >= -1 && rel <= 2) { nearCount++; continue; }
      if (rel === -2 || (rel >= 3 && rel <= 5)) { midCount++; continue; }
      const d = Math.hypot(ch.cx - cam.pos[0], ch.cy - cam.pos[1], ch.cz - cam.pos[2]) - ch.radius * 0.55;
      if (d > FAR_CHUNK_DIST || !sphereInFrustum(this.frustum, ch.cx, ch.cy, ch.cz, ch.radius)) culled++;
      else if (d <= NEAR_CHUNK_DIST) nearCount++;
      else midCount++;
    }
    this.chunkStats.near = nearCount;
    this.chunkStats.mid = midCount;
    this.chunkStats.culled = culled;

    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 1. Sky dome + clouds (1 DC)
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.skyProg);
    gl.uniformMatrix4fv(this.skyU.invVP, false, this.invViewProj);
    gl.uniform1f(this.skyU.time, elapsedSec);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.procTex.cloudTex);
    gl.bindVertexArray(this.skyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3); dc++;
    gl.depthMask(true);

    // 2. Non-repeating sparkling coastal ocean (1 DC)
    gl.useProgram(this.oceanProg);
    gl.uniformMatrix4fv(this.oceanU.vp, false, this.viewProj);
    gl.uniform3fv(this.oceanU.camPos, cam.pos);
    gl.uniform1f(this.oceanU.time, elapsedSec);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.procTex.waveTex);
    gl.bindVertexArray(this.oceanVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6); dc++;

    gl.enable(gl.CULL_FACE);

    // 3. Global 1K PBR Terrain pass (Headland + 1 merged seamless coastal cliff mesh = 2 DC!)
    gl.useProgram(this.terrainProg);
    gl.uniformMatrix4fv(this.terrainU.vp, false, this.viewProj);
    gl.uniform3fv(this.terrainU.camPos, cam.pos);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.pbr.rockDiff);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.pbr.rockNor);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.pbr.rockRough);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.pbr.grassDiff);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.pbr.grassNor);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, this.pbr.grassRough);
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, this.procTex.cloudTex);

    gl.bindVertexArray(this.headlandGpu.vao);
    gl.drawElements(gl.TRIANGLES, this.headlandGpu.count, this.headlandGpu.type, 0); dc++;
    gl.bindVertexArray(this.globalTerrainGpu.vao);
    gl.drawElements(gl.TRIANGLES, this.globalTerrainGpu.count, this.globalTerrainGpu.type, 0); dc++;

    // 4. Watertight 1K PBR Road / Concrete Seawall / Curb / Gravel Shoulder (1 seamless draw = 1 DC!)
    gl.useProgram(this.roadProg);
    gl.uniformMatrix4fv(this.roadU.vp, false, this.viewProj);
    gl.uniform3fv(this.roadU.camPos, cam.pos);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.pbr.asphaltDiff);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.pbr.asphaltNor);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.pbr.asphaltRough);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.pbr.concreteDiff);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.pbr.concreteNor);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, this.pbr.concreteRough);
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, this.pbr.rockDiff);

    gl.bindVertexArray(this.globalRoadGpu.vao);
    gl.drawElements(gl.TRIANGLES, this.globalRoadGpu.count, this.globalRoadGpu.type, 0); dc++;

    // 5. Static W-beam guardrails + Distant Arched Coastal Viaduct landmark (2 DC)
    gl.useProgram(this.staticPropProg);
    gl.uniformMatrix4fv(this.staticPropU.vp, false, this.viewProj);
    gl.uniform3fv(this.staticPropU.camPos, cam.pos);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.pbr.rockDiff);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.pbr.concreteDiff);

    gl.uniform3f(this.staticPropU.color, 0.70, 0.68, 0.64);
    gl.uniform1i(this.staticPropU.mode, 4); // concrete viaduct
    gl.bindVertexArray(this.viaductGpu.vao);
    gl.drawElements(gl.TRIANGLES, this.viaductGpu.count, this.viaductGpu.type, 0); dc++;

    gl.uniform3f(this.staticPropU.color, 0.52, 0.54, 0.56);
    gl.uniform1i(this.staticPropU.mode, 2); // steel W-beam guardrail
    gl.bindVertexArray(this.globalRailGpu.vao);
    gl.drawElements(gl.TRIANGLES, this.globalRailGpu.count, this.globalRailGpu.type, 0); dc++;

    // 6. Batched global instanced props (4 DC total)
    gl.useProgram(this.propProg);
    gl.uniformMatrix4fv(this.propU.vp, false, this.viewProj);
    gl.uniform3fv(this.propU.camPos, cam.pos);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.pbr.rockDiff);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.pbr.concreteDiff);

    if (this.globalBoulderVao && this.globalBoulderCount > 0) {
      gl.uniform1i(this.propU.mode, 3);
      gl.bindVertexArray(this.globalBoulderVao);
      gl.drawElementsInstanced(gl.TRIANGLES, this.boulderBase.count, this.boulderBase.type, 0, this.globalBoulderCount); dc++;
    }
    if (this.globalPostVao && this.globalPostCount > 0) {
      gl.uniform3f(this.propU.color, 0.30, 0.32, 0.34);
      gl.uniform1i(this.propU.mode, 0);
      gl.bindVertexArray(this.globalPostVao);
      gl.drawElementsInstanced(gl.TRIANGLES, this.postBase.count, this.postBase.type, 0, this.globalPostCount); dc++;
    }
    if (this.globalLampVao && this.globalLampCount > 0) {
      gl.uniform3f(this.propU.color, 0.38, 0.40, 0.42);
      gl.uniform1i(this.propU.mode, 0);
      gl.bindVertexArray(this.globalLampVao);
      gl.drawElementsInstanced(gl.TRIANGLES, this.lampBase.count, this.lampBase.type, 0, this.globalLampCount); dc++;
    }
    if (this.globalChevVao && this.globalChevCount > 0) {
      gl.uniform1i(this.propU.mode, 1);
      gl.bindVertexArray(this.globalChevVao);
      gl.drawElementsInstanced(gl.TRIANGLES, this.chevBase.count, this.chevBase.type, 0, this.globalChevCount); dc++;
    }

    // 7. Instanced 3-Plane Crossed Coastal Foliage (1 batched draw = 1 DC!)
    gl.disable(gl.CULL_FACE);
    if (this.globalFoliageVao && this.globalFoliageCount > 0) {
      gl.useProgram(this.foliageProg);
      gl.uniformMatrix4fv(this.foliageU.vp, false, this.viewProj);
      gl.uniform1f(this.foliageU.time, elapsedSec);
      gl.uniform3fv(this.foliageU.camPos, cam.pos);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.foliageTex);
      gl.bindVertexArray(this.globalFoliageVao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 18, this.globalFoliageCount); dc++;
    }

    // 8. Shoreline crashing wave foam ribbon (1 DC)
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(this.foamProg);
    gl.uniformMatrix4fv(this.foamU.vp, false, this.viewProj);
    gl.uniform3fv(this.foamU.camPos, cam.pos);
    gl.uniform1f(this.foamU.time, elapsedSec);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.procTex.waveTex);
    gl.bindVertexArray(this.foamVao);
    gl.drawElements(gl.TRIANGLES, this.foamCount, gl.UNSIGNED_INT, 0); dc++;

    // 9. Grounded car shadow (fast zero-FBO analytical contact shadow on LOW/MED/HIGH; 9-tap PCF on ULTRA)
    const avgClear = (car.wheels[0].clearance + car.wheels[1].clearance + car.wheels[2].clearance + car.wheels[3].clearance) * 0.25;
    const shadowAlpha = Math.max(0.10, 0.46 - avgClear * 0.34);
    mat4FromYXZ(this.shadowMat, car.x, car.roadY + 0.025, car.z, car.yaw, car.roadPitch, car.roadRoll, 1, 1, 1);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    if (this.useShadowFbo && this.pcfShadowSupported && this.shadowTex) {
      gl.useProgram(this.pcfShadowProg);
      gl.uniformMatrix4fv(this.pcfU.model, false, this.shadowMat);
      gl.uniformMatrix4fv(this.pcfU.vp, false, this.viewProj);
      gl.uniformMatrix4fv(this.pcfU.lightVP, false, this.lightVP);
      gl.uniform1f(this.pcfU.alpha, shadowAlpha);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
      gl.bindVertexArray(this.shadowVao);
      gl.drawArrays(gl.TRIANGLES, 0, 6); dc++;
      gl.bindTexture(gl.TEXTURE_2D, null);
    } else {
      const cy = Math.cos(car.yaw), sy = Math.sin(car.yaw);
      const sx = -this.sunDir[0], sz = -this.sunDir[2];
      const offX = Math.max(-0.22, Math.min(0.22, (sx * cy - sz * sy) * 0.24));
      const offZ = Math.max(-0.22, Math.min(0.22, (sx * sy + sz * cy) * 0.24));
      gl.useProgram(this.contactShadowProg);
      gl.uniformMatrix4fv(this.contactU.model, false, this.shadowMat);
      gl.uniformMatrix4fv(this.contactU.vp, false, this.viewProj);
      gl.uniform1f(this.contactU.alpha, shadowAlpha);
      gl.uniform2f(this.contactU.offset, offX, offZ);
      gl.bindVertexArray(this.shadowVao);
      gl.drawArrays(gl.TRIANGLES, 0, 6); dc++;
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    gl.activeTexture(gl.TEXTURE0);

    // 10. Player car: Real textured GLB Koenigsegg PBR renderer (or metallic-blue fallback coupe!)
    if (this.glbCar) {
      const carBaseY = car.y - this.carDims.restRideHeight;
      mat4FromYXZ(this.chassisMat, car.x, carBaseY, car.z, car.yaw, car.pitch, car.roll, 1, 1, 1);
      gl.useProgram(this.glbCarProg);
      gl.uniformMatrix4fv(this.glbU.vp, false, this.viewProj);
      gl.uniform3fv(this.glbU.camPos, cam.pos);
      gl.uniform1i(this.glbU.brakeBoost, car.brakeActive ? 1 : 0);
      gl.uniform1f(this.glbU.bashSide, car.bashSide || 1);
      gl.uniform1f(this.glbU.bashRim, car.bashFlash);

      const drawPrim = (p) => {
        const m = p.mat;
        if (m.doubleSided) gl.disable(gl.CULL_FACE);
        else gl.enable(gl.CULL_FACE);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.baseColorTex);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, m.mrTex);
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, m.normalTex);
        gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, m.emissiveTex);
        gl.uniform4fv(this.glbU.baseColorFactor, m.baseColorFactor);
        gl.uniform1f(this.glbU.metallicFactor, m.metallicFactor);
        gl.uniform1f(this.glbU.roughnessFactor, m.roughnessFactor);
        gl.uniform3fv(this.glbU.emissiveFactor, m.emissiveFactor);
        gl.uniform1f(this.glbU.clearcoat, m.clearcoatFactor);
        gl.uniform1f(this.glbU.clearcoatRough, m.clearcoatRoughness);
        gl.uniform1f(this.glbU.normalScale, m.normalScale);
        gl.uniform1i(this.glbU.hasNormal, m.hasNormalMap ? 1 : 0);
        gl.uniform1i(this.glbU.isTailLight, m.isTailLight ? 1 : 0);
        gl.uniform1i(this.glbU.isHeadLight, m.isHeadLight ? 1 : 0);
        gl.uniform1i(this.glbU.isGlass, m.isGlass ? 1 : 0);
        gl.bindVertexArray(p.vao);
        gl.drawElements(gl.TRIANGLES, p.count, p.indexType, 0); dc++;
      };

      mat4Multiply(this.glbBodyMat, this.chassisMat, this.glbCar.bodyAlignedMat);
      gl.uniformMatrix4fv(this.glbU.model, false, this.glbBodyMat);
      for (const p of this.glbCar.bodyPrimsOpaque) drawPrim(p);

      for (let i = 0; i < this.glbCar.wheels.length; i++) {
        const w = this.glbCar.wheels[i];
        const physW = car.wheels[i] || car.wheels[0];
        const yOff = w.restCenterY + (physW.localY - (-0.26));
        mat4ChildWheel(this.wheelMat, this.chassisMat, w.normX, yOff, w.normZ, w.steer ? car.steerAngle : 0, car.spinAngle, this.tmpMat);
        mat4Multiply(this.glbWheelMat, this.wheelMat, w.spinBasis);
        gl.uniformMatrix4fv(this.glbU.model, false, this.glbWheelMat);
        for (const p of w.prims) drawPrim(p);
      }

      if (this.glbCar.bodyPrimsGlass.length > 0) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.uniformMatrix4fv(this.glbU.model, false, this.glbBodyMat);
        for (const p of this.glbCar.bodyPrimsGlass) drawPrim(p);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
      gl.enable(gl.CULL_FACE);
      gl.activeTexture(gl.TEXTURE0);
    } else {
      mat4FromYXZ(this.chassisMat, car.x, car.y, car.z, car.yaw, car.pitch, car.roll, 1, 1, 1);
      gl.useProgram(this.carProg);
      gl.uniformMatrix4fv(this.carU.vp, false, this.viewProj);
      gl.uniform3fv(this.carU.camPos, cam.pos);
      gl.uniform1f(this.carU.bashSide, car.bashSide || 1);
      gl.uniform1f(this.carU.bashRim, car.bashFlash);
      gl.uniformMatrix4fv(this.carU.model, false, this.chassisMat);

      gl.bindVertexArray(this.coupeBodyGpu.vao);
      gl.uniform3f(this.carU.color, 0.022, 0.092, 0.39);
      gl.uniform3f(this.carU.accent, 0.2, 0.2, 0.2);
      gl.uniform1f(this.carU.spec, 1.35); gl.uniform1f(this.carU.coat, 0.96); gl.uniform1f(this.carU.emissive, 0.0);
      gl.uniform1i(this.carU.mode, 0);
      gl.drawElements(gl.TRIANGLES, this.coupeBodyGpu.count, this.coupeBodyGpu.type, 0); dc++;

      gl.bindVertexArray(this.coupeCabinGpu.vao);
      gl.uniform3f(this.carU.color, 0.015, 0.022, 0.032);
      gl.uniform1f(this.carU.spec, 1.55); gl.uniform1f(this.carU.coat, 1.0); gl.uniform1f(this.carU.emissive, 0.0);
      gl.uniform1i(this.carU.mode, 3);
      gl.drawElements(gl.TRIANGLES, this.coupeCabinGpu.count, this.coupeCabinGpu.type, 0); dc++;

      gl.uniform1i(this.carU.mode, 2); gl.uniform1f(this.carU.spec, 0.1); gl.uniform1f(this.carU.coat, 0.0);
      gl.bindVertexArray(this.headlightsGpu.vao);
      gl.uniform3f(this.carU.color, 1.1, 1.08, 0.96); gl.uniform1f(this.carU.emissive, 0.55);
      gl.drawElements(gl.TRIANGLES, this.headlightsGpu.count, this.headlightsGpu.type, 0); dc++;

      gl.bindVertexArray(this.taillightsGpu.vao);
      if (car.brakeActive) { gl.uniform3f(this.carU.color, 1.9, 0.14, 0.05); gl.uniform1f(this.carU.emissive, 1.85); }
      else { gl.uniform3f(this.carU.color, 0.90, 0.07, 0.03); gl.uniform1f(this.carU.emissive, 0.56); }
      gl.drawElements(gl.TRIANGLES, this.taillightsGpu.count, this.taillightsGpu.type, 0); dc++;

      gl.bindVertexArray(this.wheelGpu.vao);
      gl.uniform3f(this.carU.color, 0.025, 0.027, 0.030);
      gl.uniform3f(this.carU.accent, 0.38, 0.36, 0.31);
      gl.uniform1f(this.carU.spec, 0.25); gl.uniform1f(this.carU.coat, 0.08); gl.uniform1f(this.carU.emissive, 0.0);
      gl.uniform1i(this.carU.mode, 1);
      for (let i = 0; i < 4; i++) {
        const w = car.wheels[i];
        mat4ChildWheel(this.wheelMat, this.chassisMat, w.lx, w.localY, w.lz, w.steer ? car.steerAngle : 0, car.spinAngle, this.tmpMat);
        gl.uniformMatrix4fv(this.carU.model, false, this.wheelMat);
        gl.drawElements(gl.TRIANGLES, this.wheelGpu.count, this.wheelGpu.type, 0); dc++;
      }
    }

    // 11. Additive bash sparks (1 draw only while alive)
    if (this.sparkAlive > 0) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.depthMask(false); gl.disable(gl.CULL_FACE);
      gl.useProgram(this.sparkProg);
      gl.uniformMatrix4fv(this.sparkU.vp, false, this.viewProj);
      gl.uniform3fv(this.sparkU.camRight, this.camRight);
      gl.uniform3fv(this.sparkU.camUp, this.camUp);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.sparkInstVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.sparkData);
      gl.bindVertexArray(this.sparkVao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, MAX_SPARKS); dc++;
      gl.depthMask(true); gl.disable(gl.BLEND); gl.enable(gl.CULL_FACE);
    }

    this.drawCalls = dc;
  }
}
