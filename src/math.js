// @ts-check
/**
 * Zero-allocation Float32Array math helpers for WebGL2.
 * Right-handed coordinate system: +X right, +Y up, -Z forward.
 */

/** @param {number} v @param {number} lo @param {number} hi */
export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** @param {number} a @param {number} b @param {number} t */
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Shortest signed angle difference from a to b in [-pi, pi]. */
/** @param {number} a @param {number} b */
export function angleDiff(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** @param {number} a @param {number} b @param {number} t */
export function lerpAngle(a, b, t) {
  return a + angleDiff(a, b) * t;
}

/** Exponential frame-rate-independent smoothing factor. */
/** @param {number} rate @param {number} dt */
export function expLerpFactor(rate, dt) {
  return 1 - Math.exp(-rate * dt);
}

/** Create identity 4x4 column-major matrix. */
export function mat4Create() {
  const m = new Float32Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

/** @param {Float32Array} out */
export function mat4Identity(out) {
  out.fill(0);
  out[0] = 1;
  out[5] = 1;
  out[10] = 1;
  out[15] = 1;
  return out;
}

/**
 * Column-major matrix multiply: out = a * b (aliasing-safe only if out !== a && out !== b).
 * @param {Float32Array} out
 * @param {Float32Array} a
 * @param {Float32Array} b
 */
export function mat4Multiply(out, a, b) {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

  let b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3];
  out[0] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

  b0 = b[4]; b1 = b[5]; b2 = b[6]; b3 = b[7];
  out[4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[5] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[6] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[7] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

  b0 = b[8]; b1 = b[9]; b2 = b[10]; b3 = b[11];
  out[8] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[9] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[10] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[11] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;

  b0 = b[12]; b1 = b[13]; b2 = b[14]; b3 = b[15];
  out[12] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
  out[13] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
  out[14] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
  out[15] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
  return out;
}

/**
 * Perspective projection matrix.
 * @param {Float32Array} out
 * @param {number} fovyRad
 * @param {number} aspect
 * @param {number} near
 * @param {number} far
 */
export function mat4Perspective(out, fovyRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovyRad * 0.5);
  out.fill(0);
  out[0] = f / Math.max(aspect, 0.001);
  out[5] = f;
  out[11] = -1;
  const nf = 1 / (near - far);
  out[10] = (far + near) * nf;
  out[14] = 2 * far * near * nf;
  return out;
}

/**
 * Right-handed orthographic projection matrix (used for sun-space car PCF shadow map).
 * @param {Float32Array} out
 * @param {number} left
 * @param {number} right
 * @param {number} bottom
 * @param {number} top
 * @param {number} near
 * @param {number} far
 */
export function mat4Ortho(out, left, right, bottom, top, near, far) {
  const lr = 1 / (left - right);
  const bt = 1 / (bottom - top);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = -2 * lr;
  out[5] = -2 * bt;
  out[10] = 2 * nf;
  out[12] = (left + right) * lr;
  out[13] = (top + bottom) * bt;
  out[14] = (far + near) * nf;
  out[15] = 1;
  return out;
}

/**
 * Right-handed lookAt matrix.
 * @param {Float32Array} out
 * @param {number} ex
 * @param {number} ey
 * @param {number} ez
 * @param {number} cx
 * @param {number} cy
 * @param {number} cz
 * @param {number} ux
 * @param {number} uy
 * @param {number} uz
 */
export function mat4LookAt(out, ex, ey, ez, cx, cy, cz, ux, uy, uz) {
  let zx = ex - cx;
  let zy = ey - cy;
  let zz = ez - cz;
  let len = Math.hypot(zx, zy, zz);
  if (len < 1e-6) {
    zx = 0; zy = 0; zz = 1;
  } else {
    len = 1 / len;
    zx *= len; zy *= len; zz *= len;
  }

  let xx = uy * zz - uz * zy;
  let xy = uz * zx - ux * zz;
  let xz = ux * zy - uy * zx;
  len = Math.hypot(xx, xy, xz);
  if (len < 1e-6) {
    xx = 1; xy = 0; xz = 0;
  } else {
    len = 1 / len;
    xx *= len; xy *= len; xz *= len;
  }

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * ex + xy * ey + xz * ez);
  out[13] = -(yx * ex + yy * ey + yz * ez);
  out[14] = -(zx * ex + zy * ey + zz * ez);
  out[15] = 1;
  return out;
}

/**
 * Build TRS matrix: T(x,y,z) * Ry(yaw) * Rx(pitch) * Rz(roll) * S(sx,sy,sz).
 * Matches vehicle orientation: yaw turns left (+CCW around +Y),
 * pitch nose-up is positive (+CCW around +X), roll right-down is negative.
 * @param {Float32Array} out
 * @param {number} tx
 * @param {number} ty
 * @param {number} tz
 * @param {number} yaw
 * @param {number} pitch
 * @param {number} roll
 * @param {number} sx
 * @param {number} sy
 * @param {number} sz
 */
export function mat4FromYXZ(out, tx, ty, tz, yaw, pitch, roll, sx, sy, sz) {
  const cy = Math.cos(yaw), syw = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);

  // R = Ry * Rx * Rz
  const r00 = cy * cr + syw * sp * sr;
  const r01 = cp * sr;
  const r02 = -syw * cr + cy * sp * sr;

  const r10 = -cy * sr + syw * sp * cr;
  const r11 = cp * cr;
  const r12 = syw * sr + cy * sp * cr;

  const r20 = syw * cp;
  const r21 = -sp;
  const r22 = cy * cp;

  out[0] = r00 * sx;
  out[1] = r01 * sx;
  out[2] = r02 * sx;
  out[3] = 0;

  out[4] = r10 * sy;
  out[5] = r11 * sy;
  out[6] = r12 * sy;
  out[7] = 0;

  out[8] = r20 * sz;
  out[9] = r21 * sz;
  out[10] = r22 * sz;
  out[11] = 0;

  out[12] = tx;
  out[13] = ty;
  out[14] = tz;
  out[15] = 1;
  return out;
}

/**
 * Transform basis matrix for a child wheel attached to chassis space:
 * M_out = M_parent * T(lx, ly, lz) * Ry(steerYaw) * Rx(spinAngle) * S(sx, sy, sz).
 * Here we compute it directly without allocating temp matrices.
 * @param {Float32Array} out
 * @param {Float32Array} pMat - parent matrix (unscaled rigid body matrix)
 * @param {number} lx
 * @param {number} ly
 * @param {number} lz
 * @param {number} steerYaw
 * @param {number} spinAngle
 * @param {Float32Array} tmp
 */
export function mat4ChildWheel(out, pMat, lx, ly, lz, steerYaw, spinAngle, tmp) {
  const cy = Math.cos(steerYaw), sy = Math.sin(steerYaw);
  const cx = Math.cos(spinAngle), sx = Math.sin(spinAngle);

  // Local matrix: T(lx,ly,lz) * Ry(steerYaw) * Rx(spinAngle)
  tmp[0] = cy;
  tmp[1] = 0;
  tmp[2] = -sy;
  tmp[3] = 0;

  tmp[4] = sy * sx;
  tmp[5] = cx;
  tmp[6] = cy * sx;
  tmp[7] = 0;

  tmp[8] = sy * cx;
  tmp[9] = -sx;
  tmp[10] = cy * cx;
  tmp[11] = 0;

  tmp[12] = lx;
  tmp[13] = ly;
  tmp[14] = lz;
  tmp[15] = 1;

  return mat4Multiply(out, pMat, tmp);
}
