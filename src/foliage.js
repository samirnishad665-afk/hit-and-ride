// @ts-check
/**
 * Procedural 512x256 RGBA offscreen canvas atlas for realistic coastal foliage.
 * Uses fine painterly conifer needle sprays, airy branch gaps, textured furrowed bark,
 * deep olive shadow cores, and warm sunlit coastal tips (NO cartoonish bright green blobs!).
 *
 * Tile layout (3 vertical slots across U [0..1]):
 *  - [0.00..0.38]: Mediterranean umbrella stone pine (multi-branch layered needle pads)
 *  - [0.38..0.66]: Coastal Italian cypress (dense vertical needle spire)
 *  - [0.66..1.00]: Dry coastal olive scrub bush (grounded ragged Mediterranean maquis)
 */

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

/** Draw individual fine conifer needle clusters with directional sunlight & airy gaps. */
function drawNeedlePad(ctx, cx, cy, rx, ry, rand, tone) {
  const palette = tone === 'cypress'
    ? [[28, 42, 24], [42, 58, 33], [64, 80, 44]]
    : tone === 'bush'
      ? [[42, 52, 30], [64, 74, 42], [94, 102, 56]]
      : [[32, 46, 26], [52, 68, 38], [84, 98, 52]];

  const counts = tone === 'cypress' ? [68, 84, 46] : [58, 72, 42];
  const shifts = [
    { dx: rx * 0.08, dy: ry * 0.16, col: palette[0], s: 1.0 },
    { dx: 0, dy: 0, col: palette[1], s: 0.85 },
    { dx: -rx * 0.12, dy: -ry * 0.22, col: palette[2], s: 0.68 },
  ];

  for (let li = 0; li < 3; li++) {
    const sh = shifts[li];
    const cnt = counts[li];
    for (let i = 0; i < cnt; i++) {
      const ang = rand() * Math.PI * 2;
      const rad = Math.pow(rand(), 0.62);
      const px = cx + sh.dx + Math.cos(ang) * rx * rad;
      const py = cy + sh.dy + Math.sin(ang) * ry * rad;
      const shade = 0.80 + rand() * 0.36;
      ctx.fillStyle = `rgb(${Math.min(255, Math.round(sh.col[0] * shade))},${Math.min(255, Math.round(sh.col[1] * shade))},${Math.min(255, Math.round(sh.col[2] * shade))})`;

      // Starred spiky needle spray (3-4 fine overlapping strokes per tuft — looks crisp & natural!)
      const sprays = 3;
      const baseLen = (tone === 'cypress' ? 5.5 : 7.5) * sh.s + rand() * 5.0;
      for (let k = 0; k < sprays; k++) {
        const a2 = (rand() - 0.5) * 2.2 - (tone === 'cypress' ? Math.PI * 0.5 : 0);
        const w = (1.6 + rand() * 2.0) * sh.s;
        ctx.beginPath();
        ctx.ellipse(
          px + Math.cos(a2) * baseLen * 0.22,
          py + Math.sin(a2) * baseLen * 0.16,
          baseLen * (0.65 + rand() * 0.45),
          w,
          a2,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
    }
  }
}

function drawBarkTrunk(ctx, x0, y0, x1, y1, widthBottom, widthTop, rand) {
  ctx.save();
  ctx.strokeStyle = '#3b2e23';
  ctx.lineCap = 'round';
  ctx.lineWidth = widthBottom;
  ctx.beginPath();
  ctx.moveTo(x0 - 2, y0);
  ctx.quadraticCurveTo((x0 + x1) * 0.5 - 3, (y0 + y1) * 0.55, x1, y1);
  ctx.stroke();

  // Root flare
  ctx.fillStyle = '#33271e';
  ctx.beginPath();
  ctx.moveTo(x0 - widthBottom * 0.95, y0);
  ctx.quadraticCurveTo(x0 - widthBottom * 0.5, y0 - 18, x0 - widthTop * 0.6, y0 - 34);
  ctx.lineTo(x0 + widthTop * 0.6, y0 - 34);
  ctx.quadraticCurveTo(x0 + widthBottom * 0.5, y0 - 18, x0 + widthBottom * 0.95, y0);
  ctx.closePath();
  ctx.fill();

  // Furrowed sunlit warm-grey bark ridge strokes
  for (let i = 0; i < 6; i++) {
    const off = (i - 2.5) * (widthBottom * 0.16);
    ctx.strokeStyle = i < 2 ? '#6e5b48' : '#2c2219';
    ctx.lineWidth = 1.1 + rand() * 1.0;
    ctx.beginPath();
    ctx.moveTo(x0 + off, y0);
    ctx.quadraticCurveTo((x0 + x1) * 0.5 + off * 0.6, (y0 + y1) * 0.5, x1 + off * 0.35, y1);
    ctx.stroke();
  }
  ctx.restore();
}

export function createFoliageAtlasTexture(gl) {
  const W = 512, H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable for procedural foliage atlas');
  ctx.clearRect(0, 0, W, H);

  const rand = makeRng(9021042);

  // --- Slot 0 [0..194]: Mediterranean Umbrella Stone Pine ---
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 194, H);
  ctx.clip();

  drawBarkTrunk(ctx, 97, 256, 94, 96, 13, 5, rand);
  ctx.strokeStyle = '#3f3126';
  const limbs = [
    [95, 132, 46, 86, 5.2],
    [95, 126, 146, 84, 5.0],
    [94, 114, 68, 70, 4.0],
    [94, 112, 124, 68, 3.8],
    [94, 102, 96, 52, 3.2],
  ];
  ctx.lineCap = 'round';
  for (const [ax, ay, bx, by, lw] of limbs) {
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo((ax + bx) * 0.5, (ay + by) * 0.5 + 8, bx, by);
    ctx.stroke();
  }

  // Layered airy dark-olive conifer needle crowns
  drawNeedlePad(ctx, 44, 78, 36, 17, rand, 'pine');
  drawNeedlePad(ctx, 148, 76, 36, 17, rand, 'pine');
  drawNeedlePad(ctx, 74, 58, 38, 19, rand, 'pine');
  drawNeedlePad(ctx, 122, 56, 38, 19, rand, 'pine');
  drawNeedlePad(ctx, 97, 40, 48, 22, rand, 'pine');
  ctx.restore();

  // --- Slot 1 [194..338]: Coastal Italian Cypress (tall slender dark green spire) ---
  ctx.save();
  ctx.beginPath();
  ctx.rect(194, 0, 144, H);
  ctx.clip();
  drawBarkTrunk(ctx, 266, 256, 266, 204, 11, 6, rand);
  const tiers = [
    [266, 212, 38, 24],
    [266, 180, 36, 25],
    [266, 146, 32, 24],
    [266, 114, 27, 22],
    [266, 82, 21, 20],
    [266, 52, 15, 18],
    [266, 28, 9, 16],
  ];
  for (const [tx, ty, rx, ry] of tiers) {
    drawNeedlePad(ctx, tx, ty, rx, ry, rand, 'cypress');
  }
  ctx.restore();

  // --- Slot 2 [338..512]: Dry Mediterranean Olive Scrub Bush ---
  ctx.save();
  ctx.beginPath();
  ctx.rect(338, 0, 174, H);
  ctx.clip();
  drawNeedlePad(ctx, 388, 214, 42, 34, rand, 'bush');
  drawNeedlePad(ctx, 464, 218, 38, 32, rand, 'bush');
  drawNeedlePad(ctx, 426, 192, 52, 40, rand, 'bush');
  drawNeedlePad(ctx, 424, 232, 46, 20, rand, 'bush');
  ctx.restore();

  const tex = gl.createTexture();
  if (!tex) throw new Error('Failed to create foliage atlas texture');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}
