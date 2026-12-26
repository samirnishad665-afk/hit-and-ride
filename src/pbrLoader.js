// @ts-check
/**
 * Non-blocking 1K CC0 PBR JPG texture loader for WebGL2.
 * Uses hardware SRGB8_ALPHA8 for Diffuse maps (zero shader pow() cost),
 * RGBA8 for NormalGL maps, and single-channel R8 for grayscale Roughness maps
 * to keep VRAM low on 3 GB RAM Android GPUs (~42 MB total w/ mipmaps vs ~64 MB).
 * Installs instant 1x1 fallback pixels so frame 1 renders with zero blank delay.
 */

/**
 * Create a 1x1 solid placeholder texture immediately.
 * @param {WebGL2RenderingContext} gl
 * @param {number[]} rgba
 * @param {boolean} isSrgb
 * @param {boolean} isSingle
 */
function makePlaceholder(gl, rgba, isSrgb, isSingle) {
  const tex = gl.createTexture();
  if (!tex) throw new Error('Failed to create texture');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const internalFmt = isSingle ? gl.R8 : isSrgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
  const fmt = isSingle ? gl.RED : gl.RGBA;
  const data = isSingle ? new Uint8Array([rgba[0]]) : new Uint8Array(rgba);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, 1, 1, 0, fmt, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

/**
 * Asynchronously load a JPG into an existing WebGL2 texture slot with mipmaps & anisotropy.
 * @param {WebGL2RenderingContext} gl
 * @param {WebGLTexture} tex
 * @param {string} url
 * @param {boolean} isSrgb
 * @param {boolean} isSingle
 * @param {any} anisoExt
 * @param {number} maxAniso
 */
function streamImageIntoTex(gl, tex, url, isSrgb, isSingle, anisoExt, maxAniso) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
        const internalFmt = isSingle ? gl.R8 : isSrgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
        const fmt = isSingle ? gl.RED : gl.RGBA;
        if (isSingle) {
          // Red channel extract directly from HTMLImageElement works in WebGL2!
          gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, img.naturalWidth, img.naturalHeight, 0, fmt, gl.UNSIGNED_BYTE, img);
        } else {
          gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, fmt, gl.UNSIGNED_BYTE, img);
        }
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        if (anisoExt && maxAniso > 1) {
          gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, maxAniso));
        }
        gl.bindTexture(gl.TEXTURE_2D, null);
        resolve(true);
      } catch (err) {
        console.warn('Texture upload fallback kept for', url, err);
        resolve(false);
      }
    };
    img.onerror = () => {
      console.warn('Failed to load PBR texture:', url);
      resolve(false);
    };
    img.src = url;
  });
}

/**
 * Create placeholder PBR texture set immediately and stream all 12 Poly Haven 1K JPGs in parallel.
 * @param {WebGL2RenderingContext} gl
 * @param {(done: number, total: number) => void} [onProgress]
 */
export function loadPbrTextures(gl, onProgress) {
  const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
  const maxAniso = anisoExt ? gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;

  const anisoCap = Math.min(4, maxAniso);
  const pbr = {
    asphaltDiff: makePlaceholder(gl, [96, 98, 102, 255], true, false),
    asphaltNor: makePlaceholder(gl, [128, 128, 255, 255], false, false),
    asphaltRough: makePlaceholder(gl, [185], false, true),

    rockDiff: makePlaceholder(gl, [145, 118, 92, 255], true, false),
    rockNor: makePlaceholder(gl, [128, 128, 255, 255], false, false),
    rockRough: makePlaceholder(gl, [215], false, true),

    grassDiff: makePlaceholder(gl, [88, 104, 52, 255], true, false),
    grassNor: makePlaceholder(gl, [128, 128, 255, 255], false, false),
    grassRough: makePlaceholder(gl, [225], false, true),

    concreteDiff: makePlaceholder(gl, [148, 140, 128, 255], true, false),
    concreteNor: makePlaceholder(gl, [128, 128, 255, 255], false, false),
    concreteRough: makePlaceholder(gl, [205], false, true),
    loaded: false,
    loadedCount: 0,
    anisotropy: anisoCap,
    setAnisotropy: (/** @type {number} */ level) => {
      if (!anisoExt) return;
      const clamped = Math.max(1, Math.min(maxAniso, level));
      pbr.anisotropy = clamped;
      for (const tex of [
        pbr.asphaltDiff, pbr.asphaltNor, pbr.asphaltRough,
        pbr.rockDiff, pbr.rockNor, pbr.rockRough,
        pbr.grassDiff, pbr.grassNor, pbr.grassRough,
        pbr.concreteDiff, pbr.concreteNor, pbr.concreteRough,
      ]) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, clamped);
      }
      gl.bindTexture(gl.TEXTURE_2D, null);
    },
  };

  /** @type {Array<[WebGLTexture, string, boolean, boolean]>} */
  const jobs = [
    [pbr.asphaltDiff, './assets/textures/asphalt_diff_1k.jpg', true, false],
    [pbr.asphaltNor, './assets/textures/asphalt_nor_gl_1k.jpg', false, false],
    [pbr.asphaltRough, './assets/textures/asphalt_rough_1k.jpg', false, true],

    [pbr.rockDiff, './assets/textures/rock_diff_1k.jpg', true, false],
    [pbr.rockNor, './assets/textures/rock_nor_gl_1k.jpg', false, false],
    [pbr.rockRough, './assets/textures/rock_rough_1k.jpg', false, true],

    [pbr.grassDiff, './assets/textures/grass_diff_1k.jpg', true, false],
    [pbr.grassNor, './assets/textures/grass_nor_gl_1k.jpg', false, false],
    [pbr.grassRough, './assets/textures/grass_rough_1k.jpg', false, true],

    [pbr.concreteDiff, './assets/textures/concrete_diff_1k.jpg', true, false],
    [pbr.concreteNor, './assets/textures/concrete_nor_gl_1k.jpg', false, false],
    [pbr.concreteRough, './assets/textures/concrete_rough_1k.jpg', false, true],
  ];

  const promises = jobs.map(([tex, url, srgb, single]) =>
    streamImageIntoTex(gl, tex, url, srgb, single, anisoExt, pbr.anisotropy).then((ok) => {
      if (ok) pbr.loadedCount++;
      if (onProgress) onProgress(pbr.loadedCount, jobs.length);
    })
  );

  const ready = Promise.all(promises).then(() => {
    pbr.loaded = true;
    pbr.setAnisotropy(pbr.anisotropy);
    return pbr;
  });

  return { pbr, ready };
}
