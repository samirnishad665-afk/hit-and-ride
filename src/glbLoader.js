// @ts-check
/**
 * Custom lightweight pure-WebGL2 glTF 2.0 binary (.glb) parser & PBR asset loader.
 * Zero external engines/libraries (no Three.js, Babylon, or external loaders).
 *
 * Supports:
 *  - Binary GLB v2 header + length validation (graceful failure on truncated files)
 *  - Embedded PNG/JPG textures via createImageBitmap / Image fallback
 *  - baseColor, metallicRoughness, normal, emissive maps + factors
 *  - KHR_materials_clearcoat, alphaMode (OPAQUE/MASK/BLEND), doubleSided
 *  - Full node TRS hierarchy, automatic hypercar scale normalization (~4.52 m long),
 *    orientation alignment (-Z forward, +Y up), and true-center wheel node rigging
 *    for FL, FR, RL, RR steering & rotation without wobble.
 */

import { mat4Create, mat4Multiply } from './math.js';

const COMP_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/** Build column-major mat4 from glTF node TRS or matrix property. */
function nodeLocalMat(node) {
  const m = mat4Create();
  if (node.matrix && node.matrix.length === 16) {
    m.set(node.matrix);
    return m;
  }
  const t = node.translation || [0, 0, 0];
  const r = node.rotation || [0, 0, 0, 1];
  const s = node.scale || [1, 1, 1];
  const [x, y, z, w] = r;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;

  m[0] = (1 - (yy + zz)) * s[0];
  m[1] = (xy + wz) * s[0];
  m[2] = (xz - wy) * s[0];
  m[3] = 0;
  m[4] = (xy - wz) * s[1];
  m[5] = (1 - (xx + zz)) * s[1];
  m[6] = (yz + wx) * s[1];
  m[7] = 0;
  m[8] = (xz + wy) * s[2];
  m[9] = (yz - wx) * s[2];
  m[10] = (1 - (xx + yy)) * s[2];
  m[11] = 0;
  m[12] = t[0];
  m[13] = t[1];
  m[14] = t[2];
  m[15] = 1;
  return m;
}

function transformPoint(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function readAccessorSlice(json, binView, accIdx) {
  const acc = json.accessors[accIdx];
  const bv = json.bufferViews[acc.bufferView];
  const compSize = COMP_BYTES[acc.componentType];
  const nComp = TYPE_COUNT[acc.type];
  const elemSize = compSize * nComp;
  const stride = bv.byteStride || elemSize;
  const baseOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const count = acc.count;

  if (stride === elemSize && baseOffset + count * elemSize <= binView.byteLength) {
    const start = binView.byteOffset + baseOffset;
    if (acc.componentType === 5126 && start % 4 === 0) {
      return new Float32Array(binView.buffer, start, count * nComp);
    }
    if (acc.componentType === 5123 && start % 2 === 0) {
      return new Uint16Array(binView.buffer, start, count * nComp);
    }
    if (acc.componentType === 5125 && start % 4 === 0) {
      return new Uint32Array(binView.buffer, start, count * nComp);
    }
    if (acc.componentType === 5121) {
      return new Uint8Array(binView.buffer, start, count * nComp);
    }
  }

  // Fallback for strided or unaligned accessors
  const out = acc.componentType === 5126
    ? new Float32Array(count * nComp)
    : acc.componentType === 5125
      ? new Uint32Array(count * nComp)
      : acc.componentType === 5123
        ? new Uint16Array(count * nComp)
        : new Uint8Array(count * nComp);

  for (let i = 0; i < count; i++) {
    const o = baseOffset + i * stride;
    for (let c = 0; c < nComp; c++) {
      const p = o + c * compSize;
      if (acc.componentType === 5126) out[i * nComp + c] = binView.getFloat32(p, true);
      else if (acc.componentType === 5125) out[i * nComp + c] = binView.getUint32(p, true);
      else if (acc.componentType === 5123) out[i * nComp + c] = binView.getUint16(p, true);
      else out[i * nComp + c] = binView.getUint8(p);
    }
  }
  return out;
}

function createSolidTexture(gl, r, g, b, a = 255) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([r, g, b, a]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

async function decodeImageFromBufferView(binView, bv, mimeType) {
  const offset = bv.byteOffset || 0;
  const bytes = new Uint8Array(binView.buffer, binView.byteOffset + offset, bv.byteLength);
  const blob = new Blob([bytes], { type: mimeType || 'image/png' });
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    } catch {
      // Fall through to HTMLImageElement
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to decode embedded GLB image'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function uploadGlbTexture(gl, source, isSrgb, maxAniso, sampler) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  const internalFmt = isSrgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.generateMipmap(gl.TEXTURE_2D);

  const wrapS = sampler?.wrapS || gl.REPEAT;
  const wrapT = sampler?.wrapT || gl.REPEAT;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  if (maxAniso > 1) {
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, maxAniso));
  }
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

/**
 * Load and prepare a textured glTF 2.0 binary hypercar for pure WebGL2 rendering.
 * @param {WebGL2RenderingContext} gl
 * @param {string} url
 * @param {number} [targetLength=4.52]
 */
export async function loadGlbCar(gl, url, targetLength = 4.52) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`GLB HTTP ${res.status} loading ${url}`);
  }
  const arrayBuf = await res.arrayBuffer();
  if (arrayBuf.byteLength < 20) {
    throw new Error(`GLB too small (${arrayBuf.byteLength} bytes)`);
  }

  const dv = new DataView(arrayBuf);
  const magic = dv.getUint32(0, true);
  const version = dv.getUint32(4, true);
  const declaredLen = dv.getUint32(8, true);
  if (magic !== 0x46546c67 || version !== 2) {
    throw new Error('Invalid GLB v2 header');
  }
  if (arrayBuf.byteLength < declaredLen) {
    throw new Error(`GLB truncated: received ${arrayBuf.byteLength} / ${declaredLen} bytes`);
  }

  const c0Len = dv.getUint32(12, true);
  const c0Type = dv.getUint32(16, true);
  if (c0Type !== 0x4e4f534a) throw new Error('GLB missing JSON chunk');
  const jsonBytes = new Uint8Array(arrayBuf, 20, c0Len);
  const json = JSON.parse(new TextDecoder().decode(jsonBytes));

  const c1Offset = 20 + c0Len;
  if (c1Offset + 8 > arrayBuf.byteLength) throw new Error('GLB missing BIN chunk');
  const c1Len = dv.getUint32(c1Offset, true);
  const c1Type = dv.getUint32(c1Offset + 4, true);
  if (c1Type !== 0x004e4942) throw new Error('GLB invalid BIN chunk');
  const binView = new DataView(arrayBuf, c1Offset + 8, c1Len);

  const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
  const maxAniso = anisoExt ? gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;

  // Fallback white/flat-normal textures so shader always samples cleanly
  const whiteTex = createSolidTexture(gl, 255, 255, 255, 255);
  const flatNormTex = createSolidTexture(gl, 128, 128, 255, 255);
  const blackTex = createSolidTexture(gl, 0, 0, 0, 255);

  // Decode embedded PNG/JPG images once and track sRGB vs linear usage per texture index
  const imageCache = new Map();
  const getImage = async (imgIdx) => {
    if (imageCache.has(imgIdx)) return imageCache.get(imgIdx);
    const imgDef = json.images[imgIdx];
    const bv = json.bufferViews[imgDef.bufferView];
    const bitmap = await decodeImageFromBufferView(binView, bv, imgDef.mimeType);
    imageCache.set(imgIdx, bitmap);
    return bitmap;
  };

  const texCache = new Map();
  const getTex = async (texInfo, isSrgb) => {
    if (!texInfo || texInfo.index === undefined) return null;
    const key = `${texInfo.index}_${isSrgb ? 's' : 'l'}`;
    if (texCache.has(key)) return texCache.get(key);
    const tDef = json.textures[texInfo.index];
    const img = await getImage(tDef.source);
    const sampler = tDef.sampler !== undefined ? json.samplers?.[tDef.sampler] : null;
    const gpuTex = uploadGlbTexture(gl, img, isSrgb, maxAniso, sampler);
    texCache.set(key, gpuTex);
    return gpuTex;
  };

  // Parse PBR materials
  const materials = [];
  for (const m of json.materials || []) {
    const pbr = m.pbrMetallicRoughness || {};
    const cc = m.extensions?.KHR_materials_clearcoat || {};
    const name = (m.name || '').toLowerCase();
    const isTailLight = name.includes('tail') || name.includes('brake');
    const isHeadLight = name.includes('head');
    const isGlass = name.includes('glass') || m.alphaMode === 'BLEND';
    const isCarbon = name.includes('carbon');
    const isPaint = name.includes('paint') || name.includes('body');
    const isTyre = name.includes('tyre') || name.includes('tire');
    const isRim = name.includes('rim') || name.includes('wheel');

    const baseColorTex = (await getTex(pbr.baseColorTexture, true)) || whiteTex;
    const mrTex = (await getTex(pbr.metallicRoughnessTexture, false)) || whiteTex;
    const normalTex = (await getTex(m.normalTexture, false)) || flatNormTex;
    const emissiveTex = (await getTex(m.emissiveTexture, true)) || (m.emissiveFactor ? whiteTex : blackTex);

    materials.push({
      name: m.name || 'unnamed',
      baseColorFactor: pbr.baseColorFactor || [1, 1, 1, 1],
      metallicFactor: pbr.metallicFactor ?? 1.0,
      roughnessFactor: pbr.roughnessFactor ?? 1.0,
      emissiveFactor: m.emissiveFactor || [0, 0, 0],
      clearcoatFactor: cc.clearcoatFactor ?? (isPaint ? 1.0 : isCarbon ? 0.78 : isGlass ? 1.0 : 0.0),
      clearcoatRoughness: cc.clearcoatRoughnessFactor ?? 0.05,
      normalScale: m.normalTexture?.scale ?? 1.0,
      hasNormalMap: Boolean(m.normalTexture),
      doubleSided: Boolean(m.doubleSided),
      alphaBlend: m.alphaMode === 'BLEND' || isGlass,
      baseColorTex,
      mrTex,
      normalTex,
      emissiveTex,
      isTailLight,
      isHeadLight,
      isGlass,
      isCarbon,
      isPaint,
      isTyre,
      isRim,
    });
  }

  // Helper to upload a primitive as interleaved pos(3)+norm(3)+uv(2) VAO (plus optional recenter offset)
  const uploadPrimitive = (prim, centerOffset = [0, 0, 0]) => {
    const pos = readAccessorSlice(json, binView, prim.attributes.POSITION);
    const nrm = prim.attributes.NORMAL !== undefined
      ? readAccessorSlice(json, binView, prim.attributes.NORMAL)
      : null;
    const uv = prim.attributes.TEXCOORD_0 !== undefined
      ? readAccessorSlice(json, binView, prim.attributes.TEXCOORD_0)
      : null;
    const vCount = pos.length / 3;
    const interleaved = new Float32Array(vCount * 8);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;

    for (let i = 0; i < vCount; i++) {
      const px = pos[i * 3] - centerOffset[0];
      const py = pos[i * 3 + 1] - centerOffset[1];
      const pz = pos[i * 3 + 2] - centerOffset[2];
      if (px < minX) minX = px; if (px > maxX) maxX = px;
      if (py < minY) minY = py; if (py > maxY) maxY = py;
      if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
      const b = i * 8;
      interleaved[b] = px; interleaved[b + 1] = py; interleaved[b + 2] = pz;
      interleaved[b + 3] = nrm ? nrm[i * 3] : 0;
      interleaved[b + 4] = nrm ? nrm[i * 3 + 1] : 1;
      interleaved[b + 5] = nrm ? nrm[i * 3 + 2] : 0;
      interleaved[b + 6] = uv ? uv[i * 2] : 0;
      interleaved[b + 7] = uv ? uv[i * 2 + 1] : 0;
    }

    let indices;
    let indexType;
    if (prim.indices !== undefined) {
      const rawIdx = readAccessorSlice(json, binView, prim.indices);
      if (rawIdx instanceof Uint32Array) { indices = rawIdx; indexType = gl.UNSIGNED_INT; }
      else if (rawIdx instanceof Uint16Array) { indices = rawIdx; indexType = gl.UNSIGNED_SHORT; }
      else { indices = new Uint16Array(rawIdx); indexType = gl.UNSIGNED_SHORT; }
    } else {
      indices = vCount > 65535 ? new Uint32Array(vCount) : new Uint16Array(vCount);
      for (let i = 0; i < vCount; i++) indices[i] = i;
      indexType = indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    }

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ebo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, interleaved, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
    gl.bindVertexArray(null);

    return {
      vao,
      count: indices.length,
      indexType,
      mat: materials[prim.material] || materials[0],
      bounds: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
    };
  };

  // Build world matrices for every node (ignoring Camera nodes)
  const nodes = json.nodes || [];
  const parentMap = new Int32Array(nodes.length).fill(-1);
  for (let i = 0; i < nodes.length; i++) {
    for (const c of nodes[i].children || []) parentMap[c] = i;
  }
  const worldMats = new Array(nodes.length);
  const computeWorld = (i) => {
    if (worldMats[i]) return worldMats[i];
    const local = nodeLocalMat(nodes[i]);
    if (parentMap[i] >= 0) {
      const out = mat4Create();
      mat4Multiply(out, computeWorld(parentMap[i]), local);
      worldMats[i] = out;
    } else {
      worldMats[i] = local;
    }
    return worldMats[i];
  };
  for (let i = 0; i < nodes.length; i++) computeWorld(i);

  // Locate Body & Wheel nodes (FL, FR, RL, RR)
  const wheelKeys = ['FL', 'FR', 'RL', 'RR'];
  const wheelNodes = {};
  let bodyNodeIdx = -1;
  for (let i = 0; i < nodes.length; i++) {
    const name = (nodes[i].name || '').trim();
    const up = name.toUpperCase();
    if (wheelKeys.includes(up) && nodes[i].mesh !== undefined) {
      wheelNodes[up] = i;
    } else if (nodes[i].mesh !== undefined && (up === 'BODY' || bodyNodeIdx === -1)) {
      bodyNodeIdx = i;
    }
  }
  if (bodyNodeIdx < 0) throw new Error('GLB contains no body mesh node');

  // Inspect Body world-space bounds (from Paint/Carbon/TailLight/HeadLight, avoiding outlier trim)
  let bMinX = Infinity, bMaxX = -Infinity, bMinY = Infinity, bMaxY = -Infinity, bMinZ = Infinity, bMaxZ = -Infinity;
  let headZSum = 0, headZCnt = 0, tailZSum = 0, tailZCnt = 0;
  const bodyMesh = json.meshes[nodes[bodyNodeIdx].mesh];
  const bodyW = worldMats[bodyNodeIdx];

  for (const p of bodyMesh.primitives) {
    const mat = materials[p.material];
    const acc = json.accessors[p.attributes.POSITION];
    if (!acc.min || !acc.max) continue;
    const corners = [];
    for (const cx of [acc.min[0], acc.max[0]]) {
      for (const cy of [acc.min[1], acc.max[1]]) {
        for (const cz of [acc.min[2], acc.max[2]]) {
          corners.push(transformPoint(bodyW, cx, cy, cz));
        }
      }
    }
    if (mat?.isPaint || mat?.isCarbon || mat?.isGlass) {
      for (const [x, y, z] of corners) {
        if (x < bMinX) bMinX = x; if (x > bMaxX) bMaxX = x;
        if (y < bMinY) bMinY = y; if (y > bMaxY) bMaxY = y;
        if (z < bMinZ) bMinZ = z; if (z > bMaxZ) bMaxZ = z;
      }
    }
    if (mat?.isHeadLight) {
      for (const [, , z] of corners) { headZSum += z; headZCnt++; }
    }
    if (mat?.isTailLight) {
      for (const [, , z] of corners) { tailZSum += z; tailZCnt++; }
    }
  }

  // Determine exact forward orientation: we need HeadLight at -Z (forward in Hit & Ride!)
  const headZ = headZCnt ? headZSum / headZCnt : -1;
  const tailZ = tailZCnt ? tailZSum / tailZCnt : 1;
  const flipY180 = headZ > tailZ;
  const bodyLenRaw = Math.max(bMaxZ - bMinZ, 1e-4);
  const scale = targetLength / bodyLenRaw;
  const centerX = (bMinX + bMaxX) * 0.5;
  const centerZ = (bMinZ + bMaxZ) * 0.5;

  // Compute wheel hubs in normalized car-local space + true geometric recentering (ZERO wobble!)
  const wheelMeshes = [];
  let wheelBottomY = Infinity;

  for (const key of wheelKeys) {
    const wi = wheelNodes[key];
    if (wi === undefined) continue;
    const wm = json.meshes[nodes[wi].mesh];
    const ww = worldMats[wi];

    // Find true local geometric center from Tyre/Rim accessor bounds
    let lMinX = Infinity, lMaxX = -Infinity, lMinY = Infinity, lMaxY = -Infinity, lMinZ = Infinity, lMaxZ = -Infinity;
    for (const p of wm.primitives) {
      const acc = json.accessors[p.attributes.POSITION];
      if (!acc.min || !acc.max) continue;
      lMinX = Math.min(lMinX, acc.min[0]); lMaxX = Math.max(lMaxX, acc.max[0]);
      lMinY = Math.min(lMinY, acc.min[1]); lMaxY = Math.max(lMaxY, acc.max[1]);
      lMinZ = Math.min(lMinZ, acc.min[2]); lMaxZ = Math.max(lMaxZ, acc.max[2]);
    }
    const localCenter = [(lMinX + lMaxX) * 0.5, (lMinY + lMaxY) * 0.5, (lMinZ + lMaxZ) * 0.5];
    const hubW = transformPoint(ww, localCenter[0], localCenter[1], localCenter[2]);

    // Check tyre bottom Y in world space for exact 0.0cm road grounding
    for (const cx of [lMinX, lMaxX]) {
      for (const cy of [lMinY, lMaxY]) {
        for (const cz of [lMinZ, lMaxZ]) {
          const [, wy] = transformPoint(ww, cx, cy, cz);
          if (wy < wheelBottomY) wheelBottomY = wy;
        }
      }
    }

    const prims = wm.primitives.map((p) => uploadPrimitive(p, localCenter));
    const normX = (hubW[0] - centerX) * scale * (flipY180 ? -1 : 1);
    const normZ = (hubW[2] - centerZ) * scale * (flipY180 ? -1 : 1);

    wheelMeshes.push({
      key,
      nodeMatrix: ww,
      hubW,
      normX,
      normZ,
      steer: key === 'FL' || key === 'FR',
      prims,
      rawBottom: wheelBottomY,
    });
  }

  // Fallback grounding if model has no wheels
  const groundY = Number.isFinite(wheelBottomY) ? wheelBottomY : bMinY;
  for (const w of wheelMeshes) {
    w.restCenterY = (w.hubW[1] - groundY) * scale;
    w.radius = w.restCenterY;
  }

  // Build root alignment matrix that transforms raw GLB world space -> Hit & Ride chassis-local (center at road y=0, -Z forward)
  const alignMat = mat4Create();
  const sSign = flipY180 ? -scale : scale;
  alignMat[0] = sSign; alignMat[5] = scale; alignMat[10] = sSign;
  alignMat[12] = -centerX * sSign;
  alignMat[13] = -groundY * scale;
  alignMat[14] = -centerZ * sSign;

  // Upload body primitives sorted opaque first, glass last
  const bodyPrimsOpaque = [];
  const bodyPrimsGlass = [];
  for (const p of bodyMesh.primitives) {
    const up = uploadPrimitive(p, [0, 0, 0]);
    if (up.mat.alphaBlend) bodyPrimsGlass.push(up);
    else bodyPrimsOpaque.push(up);
  }

  const bodyAlignedMat = mat4Create();
  mat4Multiply(bodyAlignedMat, alignMat, bodyW);

  // Align each wheel's basis (rotation only without local center shift)
  for (const w of wheelMeshes) {
    const rotPart = mat4Create();
    rotPart.set(w.nodeMatrix);
    rotPart[12] = 0; rotPart[13] = 0; rotPart[14] = 0;
    const alignRot = mat4Create();
    alignRot[0] = sSign; alignRot[5] = scale; alignRot[10] = sSign;
    const wheelAlign = mat4Create();
    mat4Multiply(wheelAlign, alignRot, rotPart);
    w.spinBasis = wheelAlign;
  }

  return {
    bodyPrimsOpaque,
    bodyPrimsGlass,
    bodyAlignedMat,
    wheels: wheelMeshes,
    scale,
    flipY180,
    targetLength,
    wheelCount: wheelMeshes.length,
    materialCount: materials.length,
    groundY,
  };
}
