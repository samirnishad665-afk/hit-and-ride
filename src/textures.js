// @ts-check
/**
 * Startup procedural seamless texture baker for mobile GPUs.
 * Eliminates expensive per-pixel FBM/value-noise loops in fragment shaders,
 * cutting fragment ALU drastically on budget 3 GB RAM Android Mali/Adreno GPUs.
 *
 * Total VRAM (with mipmaps): ~0.7 MB. Zero network requests.
 *  - cloudTex (256x256 RGBA): tileable cumulus FBM density + offset detail
 *  - waveTex (256x256 RGBA): tileable ocean wave normals (RG), height (B), foam flecks (A)
 *  (Asphalt, rock, grass, and concrete now load real CC0 1K PBR JPGs via pbrLoader.js.)
 */

function tileHash(ix, iy, period, seed) {
  let x = ((ix % period) + period) % period;
  let y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function tileValueNoise(u, v, freq, seed) {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = tileHash(ix, iy, freq, seed);
  const b = tileHash(ix + 1, iy, freq, seed);
  const c = tileHash(ix, iy + 1, freq, seed);
  const d = tileHash(ix + 1, iy + 1, freq, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function tileFbm(u, v, baseFreq, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += tileValueNoise(u, v, freq, seed + o * 31) * amp;
    norm += amp;
    freq *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/**
 * Upload RGBA Uint8Array as repeating mipmapped WebGL2 texture.
 * @param {WebGL2RenderingContext} gl
 * @param {number} size
 * @param {Uint8Array} data
 * @param {number} maxAniso
 */
function uploadTiledTexture(gl, size, data, maxAniso) {
  const tex = gl.createTexture();
  if (!tex) throw new Error('Failed to create procedural texture');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  if (maxAniso > 1) {
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, maxAniso));
  }
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

/**
 * Bake all seamless V1.5 environment textures once during renderer initialization.
 * @param {WebGL2RenderingContext} gl
 */
export function createCoastalTextures(gl) {
  const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
  const maxAniso = anisoExt ? gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;

  // 1. Cloud Noise Texture (256x256): R = broad cumulus FBM, G = crisp wispy billow FBM, B = soft veil
  const cSize = 256;
  const cData = new Uint8Array(cSize * cSize * 4);
  for (let y = 0; y < cSize; y++) {
    const v = y / cSize;
    for (let x = 0; x < cSize; x++) {
      const u = x / cSize;
      const macro = tileFbm(u, v, 4, 4, 101);
      const detail = tileFbm(u + 0.17, v + 0.31, 8, 3, 211);
      const veil = tileFbm(u + 0.43, v + 0.11, 6, 3, 307);
      const p = (y * cSize + x) * 4;
      cData[p] = Math.round(clamp01(macro) * 255);
      cData[p + 1] = Math.round(clamp01(detail) * 255);
      cData[p + 2] = Math.round(clamp01(veil) * 255);
      cData[p + 3] = 255;
    }
  }
  const cloudTex = uploadTiledTexture(gl, cSize, cData, 1);

  // 2. Ocean Wave Normal + Height + Foam Flecks (256x256)
  const wSize = 256;
  const wH = new Float32Array(wSize * wSize);
  for (let y = 0; y < wSize; y++) {
    const v = y / wSize;
    for (let x = 0; x < wSize; x++) {
      const u = x / wSize;
      // Seamless layered directional ocean swells + choppy ripples
      const swell = Math.sin((u * 3 + v * 1) * Math.PI * 2) * 0.18
                  + Math.sin((u * 2 - v * 4) * Math.PI * 2) * 0.14;
      const chop = tileFbm(u, v, 8, 3, 419) * 0.52 + tileFbm(u + 0.3, v + 0.7, 16, 2, 523) * 0.24;
      wH[y * wSize + x] = swell + chop;
    }
  }
  const wData = new Uint8Array(wSize * wSize * 4);
  for (let y = 0; y < wSize; y++) {
    const ym = (y - 1 + wSize) % wSize;
    const yp = (y + 1) % wSize;
    for (let x = 0; x < wSize; x++) {
      const xm = (x - 1 + wSize) % wSize;
      const xp = (x + 1) % wSize;
      const dx = (wH[y * wSize + xp] - wH[y * wSize + xm]) * 6.5;
      const dy = (wH[yp * wSize + x] - wH[ym * wSize + x]) * 6.5;
      const len = Math.hypot(dx, dy, 1);
      const nx = -dx / len;
      const ny = -dy / len;
      const hNorm = clamp01(wH[y * wSize + x] * 1.15 - 0.05);
      const fleck = tileValueNoise(x / wSize, y / wSize, 24, 607);
      const foam = smoothstep(0.68, 0.90, hNorm * 0.72 + fleck * 0.42);
      const p = (y * wSize + x) * 4;
      wData[p] = Math.round(clamp01(nx * 0.5 + 0.5) * 255);
      wData[p + 1] = Math.round(clamp01(ny * 0.5 + 0.5) * 255);
      wData[p + 2] = Math.round(hNorm * 255);
      wData[p + 3] = Math.round(foam * 255);
    }
  }
  const waveTex = uploadTiledTexture(gl, wSize, wData, maxAniso);

  return { cloudTex, waveTex };
}
