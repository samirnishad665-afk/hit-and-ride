// @ts-check
/**
 * Custom GLSL ES 3.00 shaders for Version 1.6 (Real 1K PBR + Chunks + Ocean Fix).
 * - Diffuse JPG maps are uploaded as hardware gl.SRGB8_ALPHA8 (linearized for free!).
 * - NormalGL maps are RGBA8; Roughness maps are single-channel R8.
 * - Triplanar anti-stretch cliff/boulder mapping (zero stretched stripes or flat blobs).
 * - Non-repeating 3-scale irrational ocean wave scrolling.
 * - Zero pitch-black shoulder/void shadows (softened daylight AO & sky fill).
 */

const COMMON_GLSL = `
const vec3 SUN_COLOR = vec3(1.42, 1.24, 0.96);
const vec3 SKY_AMBIENT = vec3(0.48, 0.68, 0.96);
const vec3 GROUND_AMBIENT = vec3(0.36, 0.34, 0.28);

vec3 safeNormalize(vec3 v, vec3 fallback) {
  float l2 = dot(v, v);
  return l2 > 1e-8 ? v * inversesqrt(l2) : fallback;
}

vec3 acesFast(vec3 x) {
  x = max(x, vec3(0.0));
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

vec3 toDisplay(vec3 linearCol) {
  return sqrt(max(acesFast(linearCol), vec3(0.0)));
}

vec3 applyCoastalFog(vec3 col, float dist, vec3 fogColor, float maxDist) {
  float t = clamp((dist - 36.0) / maxDist, 0.0, 1.0);
  return mix(col, fogColor, t * t * (1.85 - 0.85 * t));
}
`;

export const SKY_VERT = `#version 300 es
precision highp float;
out vec2 vNdc;
void main() {
  vec2 pos = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vNdc = pos;
  gl_Position = vec4(pos, 0.9999, 1.0);
}
`;

export const SKY_FRAG = `#version 300 es
precision mediump float;
in vec2 vNdc;
uniform mat4 uInvViewProj;
uniform sampler2D uCloudTex;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uTime;
out vec4 outColor;
${COMMON_GLSL}

void main() {
  highp vec4 farPos = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(farPos.xyz / max(abs(farPos.w), 1e-5) * (farPos.w < 0.0 ? -1.0 : 1.0));
  float h = clamp(dir.y, 0.0, 1.0);

  vec3 zenith = vec3(0.022, 0.135, 0.56);
  vec3 midSky = vec3(0.085, 0.34, 0.78);
  vec3 skyCol = mix(uFogColor, midSky, smoothstep(0.0, 0.16, h));
  skyCol = mix(skyCol, zenith, smoothstep(0.14, 0.72, h));

  vec3 sun = normalize(uSunDir);
  float sunAmt = max(dot(dir, sun), 0.0);
  float s2 = sunAmt * sunAmt;
  float s4 = s2 * s2;
  float s16 = s4 * s4;
  skyCol += vec3(0.95, 0.82, 0.58) * s4 * 0.22 * (1.0 - h * 0.55);
  skyCol += vec3(1.6, 1.45, 1.15) * (s16 * s16) * 0.42;
  skyCol += vec3(3.8, 3.5, 2.8) * smoothstep(0.9987, 0.9996, sunAmt);

  if (dir.y > 0.015) {
    vec2 cloudUv = dir.xz / (dir.y + 0.18) * 0.22 + vec2(uTime * 0.0022, -uTime * 0.0008);
    vec3 c1 = texture(uCloudTex, cloudUv).rgb;
    vec3 c2 = texture(uCloudTex, cloudUv + sun.xz * 0.016).rgb;
    float density = c1.r * 0.68 + c1.g * 0.32;
    float densitySun = c2.r * 0.68 + c2.g * 0.32;
    float puff = smoothstep(0.50, 0.70, density);

    float lit = clamp(0.58 + (density - densitySun) * 3.8 + sunAmt * 0.22, 0.0, 1.0);
    vec3 cloudShade = vec3(0.46, 0.58, 0.76);
    vec3 cloudBright = vec3(1.62, 1.58, 1.48);
    vec3 cloudCol = mix(cloudShade, cloudBright, lit);

    float horizonFade = smoothstep(0.02, 0.14, dir.y);
    skyCol = mix(skyCol, cloudCol, puff * horizonFade * 0.90);
  } else {
    skyCol = mix(uFogColor, vec3(0.012, 0.11, 0.28), smoothstep(0.015, -0.16, dir.y));
  }

  outColor = vec4(toDisplay(skyCol), 1.0);
}
`;

export const ROAD_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;

uniform mat4 uViewProj;
out highp vec3 vWorldPos;
out highp vec3 vNormal;
out highp vec2 vUv;

void main() {
  vWorldPos = aPos;
  vNormal = aNormal;
  vUv = aUv;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const ROAD_FRAG = `#version 300 es
precision highp float;
in highp vec3 vWorldPos;
in highp vec3 vNormal;
in highp vec2 vUv;

uniform sampler2D uAsphaltDiff;
uniform sampler2D uAsphaltNor;
uniform sampler2D uAsphaltRough;
uniform sampler2D uConcreteDiff;
uniform sampler2D uConcreteNor;
uniform sampler2D uConcreteRough;
uniform sampler2D uRockDiff;

uniform highp vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform highp float uLoopLength;
uniform highp float uStartS;

out vec4 outColor;
${COMMON_GLSL}

void main() {
  float x = vUv.x;
  float s = vUv.y;
  vec3 toCam = uCamPos - vWorldPos;
  float dist = length(toCam);

  // Seamless material zones matching 12-column stitched road profile:
  float isSeawall = 1.0 - smoothstep(-7.32, -7.08, x);
  float isRightCurb = smoothstep(6.98, 7.12, x) * (1.0 - smoothstep(7.72, 7.90, x));
  float isGravel = smoothstep(7.70, 7.95, x);
  float isAsphalt = clamp(1.0 - isSeawall - isRightCurb - isGravel, 0.0, 1.0);

  // Wrap s to exact integer tile periods so UVs stay small (0..9) on mobile GPUs!
  float sAsph = mod(s, 50.0) * 0.14;
  float sConc = mod(s, 50.0) * 0.18;
  float sRock = mod(s, 25.0) * 0.12;

  vec3 baseCol = vec3(0.0);
  vec3 nMap = vec3(0.0, 0.0, 1.0);
  float roughness = 0.85;
  float paint = 0.0;

  if (isAsphalt > 0.005) {
    vec2 aUv = vec2(x * 0.16, sAsph);
    vec3 aDiff = texture(uAsphaltDiff, aUv).rgb;
    vec3 aNor = dist < 110.0 ? (texture(uAsphaltNor, aUv).rgb * 2.0 - 1.0) : vec3(0.0, 0.0, 1.0);
    float aRough = dist < 110.0 ? texture(uAsphaltRough, aUv).r : 0.72;

    float laneDist = abs(abs(mod(x + 2.0, 4.0) - 2.0) - 0.72);
    float wear = smoothstep(0.62, 0.0, laneDist);
    vec3 asphaltCol = aDiff * (0.86 - wear * 0.14);

    // Crisp fwidth-antialiased white lane markings + start/finish checker (highp safe!)
    float fwX = clamp(fwidth(x), 0.012, 0.25);
    float fwS = clamp(fwidth(s), 0.012, 0.50);
    float dsSigned = s - uStartS;
    float dashPhase = mod(dsSigned + uLoopLength, 9.0);
    float dashMask = smoothstep(0.0, fwS, dashPhase) * (1.0 - smoothstep(3.4 - fwS, 3.4 + fwS, dashPhase));
    float divLeft = 1.0 - smoothstep(0.075 - fwX * 0.5, 0.075 + fwX * 0.5, abs(x + 2.0));
    float divRight = 1.0 - smoothstep(0.075 - fwX * 0.5, 0.075 + fwX * 0.5, abs(x - 2.0));

    float rawDS = mod(abs(dsSigned), uLoopLength);
    float distToStart = min(rawDS, max(uLoopLength - rawDS, 0.0));
    float isStartBand = 1.0 - smoothstep(1.3, 1.5, distToStart);
    float dashClear = smoothstep(1.8, 2.6, distToStart);
    float checker = mod(floor(x * 1.1) + floor((dsSigned + 1.5) * 1.25), 2.0);
    float startPaint = isStartBand * (1.0 - step(6.0, abs(x))) * checker * 0.78;

    float dashedLines = (divLeft + divRight) * dashMask * dashClear;
    float edgeLine = 1.0 - smoothstep(0.115 - fwX * 0.5, 0.115 + fwX * 0.5, abs(abs(x) - 6.0));
    float paintWear = 0.85 + 0.15 * clamp(dot(aDiff, vec3(1.2)), 0.0, 1.0);
    paint = clamp((dashedLines * 0.94 + edgeLine * 0.96 + startPaint) * paintWear, 0.0, 1.0);
    baseCol += mix(asphaltCol, vec3(0.76, 0.74, 0.70), paint) * isAsphalt;
    roughness = mix(aRough, 0.78, paint * 0.5) * isAsphalt;
    nMap = aNor * isAsphalt;
  }

  float concW = isSeawall + isRightCurb;
  if (concW > 0.005 || isGravel > 0.005) {
    vec2 cUv = vec2(sConc, vWorldPos.y * 0.35 + x * 0.25);
    vec3 cDiff = texture(uConcreteDiff, cUv).rgb;
    if (concW > 0.005) {
      vec3 cNor = dist < 95.0 ? (texture(uConcreteNor, cUv).rgb * 2.0 - 1.0) : vec3(0.0, 0.0, 1.0);
      float cRough = dist < 95.0 ? texture(uConcreteRough, cUv).r : 0.78;
      float joint = smoothstep(0.0, 0.038, abs(fract(mod(s, 4.0) * 0.25) - 0.5));
      vec3 concreteCol = cDiff * (1.12 * (0.78 + 0.22 * joint));
      baseCol += concreteCol * concW;
      roughness += cRough * concW;
      nMap += cNor * concW;
    }
    if (isGravel > 0.005) {
      vec3 gDiff = mix(cDiff * 1.05, texture(uRockDiff, vec2(x * 0.18, sRock)).rgb * 1.15, 0.55);
      baseCol += gDiff * vec3(1.06, 1.02, 0.92) * isGravel;
      roughness += 0.88 * isGravel;
    }
  }
  roughness = clamp(roughness, 0.35, 0.95);

  // NaN-proof normals! (Fixes real Android fp16 dFdx/dFdy cross-product underflow black road bug!)
  vec3 nSmooth = safeNormalize(vNormal, vec3(0.0, 1.0, 0.0));
  vec3 nGeom = nSmooth;
  if (isSeawall > 0.01) {
    vec3 fc = cross(dFdx(vWorldPos), dFdy(vWorldPos));
    float fl2 = dot(fc, fc);
    if (fl2 > 1e-10) {
      vec3 nFlat = fc * inversesqrt(fl2);
      if (dot(nFlat, nSmooth) < 0.0) nFlat = -nFlat;
      nGeom = safeNormalize(mix(nSmooth, nFlat, isSeawall), nSmooth);
    }
  }

  vec3 n = nGeom;
  if (dist < 110.0) {
    vec3 tRef = abs(nGeom.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
    vec3 tVec = safeNormalize(tRef - nGeom * dot(tRef, nGeom), vec3(1.0, 0.0, 0.0));
    vec3 bVec = safeNormalize(cross(nGeom, tVec), vec3(0.0, 0.0, 1.0));
    float nStr = isAsphalt > 0.5 ? 0.55 : 0.72;
    n = safeNormalize(nGeom + (tVec * nMap.x + bVec * nMap.y) * nStr, nGeom);
  }

  vec3 l = safeNormalize(uSunDir, vec3(-0.5, 0.7, -0.5));
  vec3 v = dist > 1e-4 ? toCam / dist : vec3(0.0, 1.0, 0.0);
  vec3 h = safeNormalize(l + v, vec3(0.0, 1.0, 0.0));

  float ndotl = max(dot(n, l), 0.0);
  float hemi = n.y * 0.5 + 0.5;
  vec3 ambient = baseCol * mix(GROUND_AMBIENT, SKY_AMBIENT, hemi) * 0.92;
  vec3 diffuse = baseCol * SUN_COLOR * ndotl * 1.05;

  float ndh = max(dot(n, h), 0.0);
  float s2 = ndh * ndh;
  float s8 = s2 * s2 * s2 * s2;
  float gloss = (1.0 - roughness * 0.78);
  float spec = mix(s8, s8 * s8, gloss) * mix(0.06, 0.30, gloss) * (1.0 - paint * 0.4);
  float fres = 1.0 - max(dot(n, v), 0.0);
  float sheen = (fres * fres * fres) * isAsphalt * 0.09 * (1.0 - paint * 0.45);

  vec3 lit = ambient + diffuse + SUN_COLOR * spec + SKY_AMBIENT * sheen;

  float leftAO = smoothstep(-7.22, -6.15, x);
  float rightAO = smoothstep(7.20, 6.20, x);
  lit *= mix(0.80, 1.0, mix(leftAO * rightAO, 1.0, clamp(isSeawall + isGravel, 0.0, 1.0)));

  lit = applyCoastalFog(lit, dist, uFogColor, 580.0);
  outColor = vec4(toDisplay(lit), 1.0);
}
`;

export const OCEAN_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
out vec3 vWorldPos;
void main() {
  vWorldPos = aPos;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const OCEAN_FRAG = `#version 300 es
precision highp float;
in vec3 vWorldPos;
uniform sampler2D uWaveTex;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uTime;
out vec4 outColor;
${COMMON_GLSL}

void main() {
  vec2 p = vWorldPos.xz;
  float dist = length(vWorldPos - uCamPos);

  vec2 uv1 = p * 0.0085 + vec2(uTime * 0.012, -uTime * 0.007);
  vec2 uv2 = vec2(p.x * 0.017 - p.y * 0.013, p.x * 0.013 + p.y * 0.017) + vec2(-uTime * 0.019, uTime * 0.013);
  vec4 w1 = texture(uWaveTex, uv1);
  vec4 w2 = texture(uWaveTex, uv2);
  float detailFade = 1.0 - smoothstep(65.0, 320.0, dist);
  vec4 w3 = detailFade > 0.01
    ? texture(uWaveTex, vec2(p.x * 0.023 + p.y * 0.043, -p.x * 0.043 + p.y * 0.023) + vec2(uTime * 0.027, uTime * 0.018))
    : vec4(0.5, 0.5, 0.5, 0.0);

  vec2 nxy = (w1.rg * 2.0 - 1.0) * 0.62
           + (w2.rg * 2.0 - 1.0) * 0.56
           + (w3.rg * 2.0 - 1.0) * (0.48 * detailFade);
  vec3 n = safeNormalize(vec3(nxy.x * 1.15, 1.0, nxy.y * 1.15), vec3(0.0, 1.0, 0.0));

  vec3 v = safeNormalize(uCamPos - vWorldPos, vec3(0.0, 1.0, 0.0));
  vec3 l = safeNormalize(uSunDir, vec3(-0.5, 0.7, -0.5));
  vec3 h = safeNormalize(l + v, vec3(0.0, 1.0, 0.0));

  float ndv = max(dot(n, v), 0.0);
  float f = 1.0 - ndv;
  float fresnel = 0.04 + 0.96 * (f * f * f * f);

  // Macro non-repeating ocean color depth shift (crisp Mediterranean sapphire-teal)
  float waveH = w1.b * 0.45 + w2.b * 0.35 + w3.b * 0.20;
  vec3 deepSapphire = vec3(0.006, 0.048, 0.135);
  vec3 coastalTeal = vec3(0.015, 0.155, 0.225);
  vec3 waterCol = mix(deepSapphire, coastalTeal, smoothstep(0.30, 0.80, waveH));

  vec3 skyRefl = mix(uFogColor * 0.52, vec3(0.045, 0.18, 0.46), clamp(reflect(-v, n).y * 2.0, 0.0, 1.0));
  vec3 col = mix(waterCol, skyRefl, fresnel * 0.46);

  // Crisp pinprick sunlit sparkle glints across wave crests (no blown-out white glare)
  float ndh = max(dot(n, h), 0.0);
  float s2 = ndh * ndh;
  float s4 = s2 * s2;
  float s16 = s4 * s4 * s4 * s4;
  float sparkle = (s16 * s16 * s16) * (1.2 + detailFade * 1.1) + (s16 * s16) * 0.09;
  col += SUN_COLOR * sparkle;

  // Natural scattered whitecap foam flecks strictly on sharp peaks
  float whitecap = smoothstep(0.73, 0.96, w1.a * 0.45 + w2.a * 0.50 + w3.a * 0.45) * detailFade * 0.40;
  col = mix(col, vec3(0.84, 0.90, 0.95), whitecap);

  col = applyCoastalFog(col, dist, uFogColor, 640.0);
  outColor = vec4(toDisplay(col), 1.0);
}
`;

export const FOAM_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
uniform mat4 uViewProj;
out vec3 vWorldPos;
out vec2 vUv;
void main() {
  vWorldPos = aPos;
  vUv = aUv;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const FOAM_FRAG = `#version 300 es
precision mediump float;
in vec3 vWorldPos;
in vec2 vUv;
uniform sampler2D uWaveTex;
uniform vec3 uCamPos;
uniform vec3 uFogColor;
uniform float uTime;
out vec4 outColor;
${COMMON_GLSL}

void main() {
  float shoreT = vUv.x;
  float s = vUv.y;

  float shallowAlpha = (1.0 - smoothstep(0.0, 0.90, shoreT)) * 0.34;
  float n1 = texture(uWaveTex, vec2(shoreT * 1.1 + uTime * 0.032, s * 0.019)).a;
  float n2 = texture(uWaveTex, vec2(shoreT * 2.3 - uTime * 0.025, s * 0.047)).b;
  float roll = sin((shoreT - n1 * 0.12 - n2 * 0.06) * 18.0 + uTime * 2.1);
  float foamBand = smoothstep(0.32, 0.85, roll * 0.52 + n1 * 0.65) * (1.0 - smoothstep(0.16, 0.88, shoreT));
  float innerSurf = (1.0 - smoothstep(0.0, 0.28 + n2 * 0.16, shoreT)) * (0.55 + 0.45 * n1);
  float foam = clamp(max(foamBand * 0.86, innerSurf), 0.0, 0.95);

  vec3 shallowCol = vec3(0.05, 0.34, 0.40);
  vec3 foamCol = vec3(0.96, 0.98, 1.0);
  vec3 col = mix(shallowCol, foamCol, smoothstep(0.14, 0.60, foam));
  float alpha = max(shallowAlpha, foam * 0.88);

  float dist = length(vWorldPos - uCamPos);
  col = applyCoastalFog(col, dist, uFogColor, 640.0);
  outColor = vec4(toDisplay(col), alpha);
}
`;

export const TERRAIN_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
uniform mat4 uViewProj;
out highp vec3 vWorldPos;
out highp vec3 vNormal;
out highp vec2 vUv;
void main() {
  vWorldPos = aPos;
  vNormal = aNormal;
  vUv = aUv;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const TERRAIN_FRAG = `#version 300 es
precision highp float;
in highp vec3 vWorldPos;
in highp vec3 vNormal;
in highp vec2 vUv;
uniform sampler2D uRockDiff;
uniform sampler2D uRockNor;
uniform sampler2D uRockRough;
uniform sampler2D uGrassDiff;
uniform sampler2D uGrassNor;
uniform sampler2D uGrassRough;
uniform sampler2D uCloudTex;
uniform highp vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
out vec4 outColor;
${COMMON_GLSL}

void main() {
  vec3 nBase = safeNormalize(vNormal, vec3(0.0, 1.0, 0.0));
  vec3 p = vWorldPos;
  vec3 toCam = uCamPos - p;
  float dist = length(toCam);

  // Fast single-projection dominant-axis cliff UV (replaces expensive 6-tap triplanar for 2-3x mobile FPS!)
  float rs = 0.115;
  vec3 an = abs(nBase);
  vec2 rockUv;
  if (an.x > an.y && an.x > an.z) {
    rockUv = vec2(p.z * rs, p.y * rs * 1.15);
  } else if (an.z > an.y) {
    rockUv = vec2(p.x * rs, p.y * rs * 1.15);
  } else {
    rockUv = p.xz * rs;
  }

  vec3 rockCol = texture(uRockDiff, rockUv).rgb;
  vec3 rockNorS = dist < 115.0 ? (texture(uRockNor, rockUv).rgb * 2.0 - 1.0) : vec3(0.0, 0.0, 1.0);
  float rockRough = dist < 115.0 ? texture(uRockRough, rockUv).r : 0.85;

  // Desaturate Poly Haven cliff_side orange-ochre -> coastal warm-grey granite/limestone
  float rLuma = dot(rockCol, vec3(0.30, 0.59, 0.11));
  rockCol = mix(vec3(rLuma), rockCol, 0.34) * vec3(0.96, 0.94, 0.89);
  rockCol *= 0.82 + 0.42 * smoothstep(0.18, 0.85, rLuma * 2.2);

  float gMacro = texture(uCloudTex, p.xz * 0.012).r;
  float slopeGrass = smoothstep(0.46, 0.76, nBase.y + (gMacro - 0.5) * 0.26);
  float lowCliffCut = vUv.x >= 0.0 ? (1.0 - smoothstep(0.20, 0.46, vUv.x + (gMacro - 0.5) * 0.16)) : 0.0;
  float seaRock = 1.0 - smoothstep(1.2, 3.0, p.y);
  float grassMask = clamp(slopeGrass * (1.0 - seaRock) * (1.0 - lowCliffCut * 0.82), 0.0, 1.0);

  vec3 baseCol = rockCol;
  float roughness = rockRough;
  vec3 nPerturb = rockNorS * 1.45;

  if (grassMask > 0.01) {
    vec2 gUv = p.xz * 0.095;
    vec3 gDiff = texture(uGrassDiff, gUv).rgb;
    vec3 gNorS = dist < 115.0 ? (texture(uGrassNor, gUv).rgb * 2.0 - 1.0) : vec3(0.0, 0.0, 1.0);
    float gRough = dist < 115.0 ? texture(uGrassRough, gUv).r : 0.88;
    float gLuma = dot(gDiff, vec3(0.30, 0.59, 0.11));
    vec3 grassBase = mix(vec3(gLuma), gDiff, 0.50);
    vec3 grassCol = grassBase * mix(vec3(0.54, 0.94, 0.38), vec3(0.76, 0.92, 0.44), gMacro) * 0.72;
    baseCol = mix(rockCol, grassCol, grassMask);
    roughness = mix(rockRough, gRough, grassMask);
    nPerturb = mix(nPerturb, gNorS * 0.50, grassMask);
  }

  vec3 n = nBase;
  if (dist < 115.0) {
    vec3 tRef = abs(nBase.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 tVec = safeNormalize(cross(tRef, nBase), vec3(1.0, 0.0, 0.0));
    vec3 bVec = safeNormalize(cross(nBase, tVec), vec3(0.0, 0.0, 1.0));
    n = safeNormalize(nBase + tVec * nPerturb.x + bVec * nPerturb.y, nBase);
  }

  float shoulderAO = vUv.x >= 0.0 ? mix(0.78, 1.0, smoothstep(0.0, 0.12, vUv.x)) : 1.0;
  baseCol *= shoulderAO;

  vec3 l = safeNormalize(uSunDir, vec3(-0.5, 0.7, -0.5));
  vec3 v = dist > 1e-4 ? toCam / dist : vec3(0.0, 1.0, 0.0);
  vec3 h = safeNormalize(l + v, vec3(0.0, 1.0, 0.0));
  float ndotl = max(dot(n, l), 0.0);
  float hemi = n.y * 0.5 + 0.5;
  float ndh = max(dot(n, h), 0.0);
  float s2 = ndh * ndh;
  float spec = (s2 * s2 * s2 * s2) * (1.0 - roughness * 0.82) * 0.14;

  vec3 lit = baseCol * (mix(GROUND_AMBIENT, SKY_AMBIENT, hemi) * 0.84 + SUN_COLOR * ndotl * 1.06) + SUN_COLOR * spec;
  lit = applyCoastalFog(lit, dist, uFogColor, 600.0);
  outColor = vec4(toDisplay(lit), 1.0);
}
`;

export const PROP_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 iCol0;
layout(location = 4) in vec4 iCol1;
layout(location = 5) in vec4 iCol2;
layout(location = 6) in vec4 iCol3;

uniform mat4 uViewProj;
out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;

void main() {
  mat4 model = mat4(iCol0, iCol1, iCol2, iCol3);
  vec4 wp = model * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vNormal = normalize(mat3(model) * aNormal);
  vUv = aUv;
  gl_Position = uViewProj * wp;
}
`;

export const STATIC_RAIL_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
uniform mat4 uViewProj;
out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vWorldPos = aPos;
  vNormal = aNormal;
  vUv = aUv;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const PROP_FRAG = `#version 300 es
precision mediump float;
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
uniform sampler2D uRockDiff;
uniform sampler2D uConcreteDiff;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform vec3 uColor;
uniform int uMode; // 0: metal, 1: chevron sign, 2: W-beam guardrail, 3: 3D triplanar rock boulder, 4: viaduct concrete
out vec4 outColor;
${COMMON_GLSL}

void main() {
  vec3 n = normalize(vNormal);
  vec3 base = uColor;
  float specStr = 0.25;

  if (uMode == 1) {
    float u = vUv.x;
    float v = vUv.y;
    float band = abs(v - 0.5) * 1.15;
    float dist = abs((0.72 - u) - band * 0.85);
    float fw = max(fwidth(dist), 0.02);
    float yellowStripe = (1.0 - smoothstep(0.16 - fw, 0.16 + fw, dist)) * step(0.12, u) * step(u, 0.88);
    base = mix(vec3(0.03, 0.03, 0.035), vec3(0.95, 0.66, 0.04), clamp(yellowStripe, 0.0, 1.0));
    specStr = 0.15;
  } else if (uMode == 2) {
    float ridge = sin(vUv.x * 9.42477);
    base *= 0.86 + ridge * 0.18;
    specStr = 0.45;
  } else if (uMode == 3) {
    vec3 bw = abs(n);
    bw /= max(bw.x + bw.y + bw.z, 0.001);
    vec3 p = vWorldPos * 0.28;
    vec3 rCol = texture(uRockDiff, p.zy).rgb * bw.x + texture(uRockDiff, p.xz).rgb * bw.y + texture(uRockDiff, p.xy).rgb * bw.z;
    float rLuma = dot(rCol, vec3(0.30, 0.59, 0.11));
    base = mix(vec3(rLuma), rCol, 0.34) * vec3(0.95, 0.93, 0.88);
    specStr = 0.10;
  } else if (uMode == 4) {
    base = texture(uConcreteDiff, vec2(vWorldPos.x * 0.06, vWorldPos.y * 0.12)).rgb * 1.15;
    specStr = 0.10;
  }

  vec3 l = normalize(uSunDir);
  vec3 v = normalize(uCamPos - vWorldPos);
  vec3 h = normalize(l + v);
  float ndotl = max(dot(n, l), 0.0);
  float hemi = n.y * 0.5 + 0.5;
  float ndh = max(dot(n, h), 0.0);
  float s2 = ndh * ndh;
  float spec = (s2 * s2 * s2 * s2) * specStr;

  vec3 lit = base * (mix(GROUND_AMBIENT, SKY_AMBIENT, hemi) * 0.85 + SUN_COLOR * ndotl * 1.0) + SUN_COLOR * spec;
  float dist = length(vWorldPos - uCamPos);
  lit = applyCoastalFog(lit, dist, uFogColor, 600.0);
  outColor = vec4(toDisplay(lit), 1.0);
}
`;

export const FOLIAGE_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aCardPos; // x=[-0.5..0.5], y=[0..1], z=planeAngleRad
layout(location = 1) in vec4 iPosScale;
layout(location = 2) in vec4 iMeta;    // x: type (0=pine,1=cypress,2=bush), y: tint, z: widthMul, w: phase

uniform mat4 uViewProj;
uniform float uTime;

out vec2 vUv;
out vec3 vWorldPos;
out float vTint;
out float vHeightT;
out float vPlaneShade;

void main() {
  float h = iPosScale.w;
  float w = h * iMeta.z;
  float ang = aCardPos.z + iMeta.w;
  float ca = cos(ang);
  float sa = sin(ang);
  float sway = sin(uTime * 1.25 + iMeta.w) * aCardPos.y * aCardPos.y * 0.12;
  vec3 horiz = vec3(ca, 0.0, sa) * (aCardPos.x * w + sway);
  vec3 worldPos = iPosScale.xyz + horiz + vec3(0.0, aCardPos.y * h, 0.0);

  vWorldPos = worldPos;
  vHeightT = aCardPos.y;
  vTint = iMeta.y;
  // Give each crossed plane slight directional depth shading (sun from -X, -Z)
  vPlaneShade = 0.80 + 0.28 * max(dot(normalize(vec3(-sa, 0.25, ca)), normalize(vec3(-0.66, 0.58, -0.47))), 0.0);

  // Atlas slots: 0 pine [0..0.379], 1 cypress [0.379..0.660], 2 bush [0.660..1.0]
  float u0 = iMeta.x < 0.5 ? 0.002 : (iMeta.x < 1.5 ? 0.381 : 0.662);
  float u1 = iMeta.x < 0.5 ? 0.377 : (iMeta.x < 1.5 ? 0.658 : 0.998);
  vUv = vec2(mix(u0, u1, aCardPos.x + 0.5), aCardPos.y);
  gl_Position = uViewProj * vec4(worldPos, 1.0);
}
`;

export const FOLIAGE_FRAG = `#version 300 es
precision mediump float;
in vec2 vUv;
in vec3 vWorldPos;
in float vTint;
in float vHeightT;
in float vPlaneShade;

uniform sampler2D uAtlas;
uniform vec3 uCamPos;
uniform vec3 uFogColor;
out vec4 outColor;
${COMMON_GLSL}

void main() {
  vec4 tex = texture(uAtlas, vUv);
  if (tex.a < 0.40) discard;
  // Decode sRGB canvas texture to linear before lighting + toDisplay()
  vec3 linTex = tex.rgb * tex.rgb;
  // Subtle natural olive/dry-coastal variation matching Poly Haven rock & grass
  vec3 albedo = linTex * mix(vec3(0.86, 0.94, 0.78), vec3(1.06, 0.98, 0.74), vTint);
  float rootAO = smoothstep(0.0, 0.26, vHeightT) * 0.48 + 0.52;
  float crownLight = mix(0.60, 1.18, clamp(vHeightT, 0.0, 1.0)) * rootAO * vPlaneShade;
  vec3 lit = albedo * (SKY_AMBIENT * 0.40 + SUN_COLOR * 0.92 * crownLight);
  float dist = length(vWorldPos - uCamPos);
  lit = applyCoastalFog(lit, dist, uFogColor, 600.0);
  outColor = vec4(toDisplay(lit), 1.0);
}
`;

export const CAR_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;

uniform mat4 uModel;
uniform mat4 uViewProj;

out vec3 vWorldPos;
out vec3 vNormal;
out vec3 vLocalPos;
out vec2 vUv;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vLocalPos = aPos;
  vUv = aUv;
  vec3 c0 = uModel[0].xyz, c1 = uModel[1].xyz, c2 = uModel[2].xyz;
  mat3 normalMat = mat3(c0 / max(dot(c0, c0), 1e-6), c1 / max(dot(c1, c1), 1e-6), c2 / max(dot(c2, c2), 1e-6));
  vNormal = normalize(normalMat * aNormal);
  gl_Position = uViewProj * wp;
}
`;

export const CAR_FRAG = `#version 300 es
precision mediump float;
in vec3 vWorldPos;
in vec3 vNormal;
in vec3 vLocalPos;
in vec2 vUv;

uniform vec3 uColor;
uniform vec3 uAccentColor;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uSpecStrength;
uniform float uEmissive;
uniform float uClearcoat;
uniform float uBashSide;
uniform float uBashRim;
uniform int uPatternMode;

out vec4 outColor;
${COMMON_GLSL}

void main() {
  vec3 n = normalize(vNormal);
  vec3 base = uColor;

  if (uPatternMode == 0) {
    vec2 e = min(vUv, 1.0 - vUv);
    base *= mix(0.84, 1.0, smoothstep(0.0, 0.04, min(e.x, e.y)));
  } else if (uPatternMode == 1) {
    float radialDist = length(vLocalPos.yz);
    float stripeX = abs(vLocalPos.z) < 0.045 ? 1.0 : 0.0;
    float stripeY = abs(vLocalPos.y) < 0.045 ? 1.0 : 0.0;
    float rimRing = smoothstep(0.11, 0.14, radialDist) * (1.0 - smoothstep(0.21, 0.24, radialDist));
    float sideFace = step(0.10, abs(vLocalPos.x));
    float treadBar = step(0.30, radialDist) * (1.0 - smoothstep(0.035, 0.065, abs(vLocalPos.y)));
    base = mix(uColor, uAccentColor, max(treadBar * 0.42, sideFace * rimRing * max(stripeX, stripeY) * 0.95));
  }

  vec3 l = normalize(uSunDir);
  vec3 v = normalize(uCamPos - vWorldPos);
  vec3 h = normalize(l + v);
  float ndotl = max(dot(n, l), 0.0);
  float hemi = n.y * 0.5 + 0.5;
  float f = 1.0 - max(dot(n, v), 0.0);
  float f2 = f * f;
  float fresnel = f2 * f2;
  float ndh = max(dot(n, h), 0.0);
  float s2 = ndh * ndh;
  float s8 = s2 * s2 * s2 * s2;
  float spec = s8 * s8 * s8 * uSpecStrength;

  vec3 reflDir = reflect(-v, n);
  vec3 skyEnv = mix(uFogColor * 0.94, vec3(0.08, 0.34, 0.86), clamp(reflDir.y * 1.7, 0.0, 1.0));
  float cloudBand = smoothstep(0.45, 0.88, sin(reflDir.x * 5.0 + reflDir.z * 3.0) * 0.5 + 0.5) * smoothstep(0.05, 0.35, reflDir.y);
  skyEnv = mix(skyEnv, vec3(1.42, 1.38, 1.30), cloudBand * 0.30);
  vec3 groundEnv = mix(vec3(0.02, 0.14, 0.28), vec3(0.18, 0.17, 0.15), smoothstep(-0.3, 0.3, reflDir.x));
  vec3 env = mix(groundEnv, skyEnv, smoothstep(-0.08, 0.08, reflDir.y));
  vec3 lit = base * (mix(GROUND_AMBIENT, SKY_AMBIENT, hemi) * 0.78 + SUN_COLOR * ndotl * 1.08)
           + SUN_COLOR * spec + env * fresnel * uClearcoat + base * uEmissive;

  if (uPatternMode == 0 && uBashRim > 0.005) {
    float sideEdge = smoothstep(0.10, 0.82, vLocalPos.x * uBashSide);
    lit += vec3(1.65, 0.72, 0.14) * sideEdge * (0.35 + 0.65 * fresnel) * uBashRim * 0.90;
  }
  if (uPatternMode == 2 && uEmissive > 0.2) lit = base * (0.9 + uEmissive);

  float dist = length(vWorldPos - uCamPos);
  lit = applyCoastalFog(lit, dist, uFogColor, 580.0);
  outColor = vec4(toDisplay(lit), 1.0);
}
`;

export const SHADOW_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
uniform mat4 uModel;
uniform mat4 uViewProj;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = uViewProj * (uModel * vec4(aPos, 1.0));
}
`;

export const SHADOW_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform float uAlpha;
uniform vec2 uShadowOffset;
out vec4 outColor;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  // Directional projected hypercar silhouette shadow + soft outer penumbra
  vec2 qProj = abs(p - uShadowOffset) - vec2(0.24, 0.44);
  float dProj = length(max(qProj, 0.0)) + min(max(qProj.x, qProj.y), 0.0);
  float projA = (1.0 - smoothstep(-0.04, 0.22, dProj)) * (uAlpha * 0.86);

  // Tight grounded chassis AO directly beneath the car body & tires
  vec2 qCore = abs(p) - vec2(0.25, 0.45);
  float dCore = length(max(qCore, 0.0)) + min(max(qCore.x, qCore.y), 0.0);
  float coreA = (1.0 - smoothstep(-0.03, 0.14, dCore)) * uAlpha;

  float edgeFade = (1.0 - smoothstep(0.62, 0.99, abs(p.x))) * (1.0 - smoothstep(0.68, 0.99, abs(p.y)));
  float a = clamp(max(projA, coreA) * edgeFade, 0.0, 0.48);
  if (a < 0.008) discard;
  outColor = vec4(0.015, 0.025, 0.045, a);
}
`;

export const SPARK_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 iPosLife;
layout(location = 2) in vec4 iVelSize;
uniform mat4 uViewProj;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
out float vLife;
out vec2 vUv;
void main() {
  float life = iPosLife.w;
  if (life <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vLife = 0.0; vUv = vec2(0.0); return; }
  vec3 velDir = length(iVelSize.xyz) > 0.01 ? normalize(iVelSize.xyz) : uCamRight;
  vec3 side = normalize(cross(velDir, vec3(0.0, 1.0, 0.0)) + uCamUp * 0.2);
  vec3 wp = iPosLife.xyz + velDir * (aCorner.x * iVelSize.w * 2.6) + side * (aCorner.y * iVelSize.w * 0.55);
  vLife = life;
  vUv = aCorner * 2.0;
  gl_Position = uViewProj * vec4(wp, 1.0);
}
`;

export const SPARK_FRAG = `#version 300 es
precision mediump float;
in float vLife;
in vec2 vUv;
out vec4 outColor;
void main() {
  float d = dot(vUv, vUv);
  if (d > 1.0 || vLife <= 0.0) discard;
  float glow = (1.0 - d) * vLife;
  outColor = vec4(mix(vec3(1.0, 0.42, 0.05), vec3(1.0, 0.92, 0.55), glow) * glow * 1.45, glow);
}
`;

/**
 * Pure WebGL2 PBR glTF 2.0 hypercar shader:
 *  - Analytical daytime coastal sky/cloud/ocean/asphalt reflection IBL
 *  - GGX specular + KHR_materials_clearcoat lacquer lobe
 *  - Screen-space cotangent normal mapping (works with or without TANGENT attribute)
 *  - Dynamic rear TailLight brake/reverse emissive boost + Side-Bash amber rim glint
 */
export const GLB_CAR_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;

uniform mat4 uModel;
uniform mat4 uViewProj;

out vec3 vWorldPos;
out vec3 vNormal;
out vec3 vLocalPos;
out vec2 vUv;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vLocalPos = aPos;
  vUv = aUv;
  vec3 c0 = uModel[0].xyz, c1 = uModel[1].xyz, c2 = uModel[2].xyz;
  mat3 nMat = mat3(c0 / max(dot(c0, c0), 1e-6), c1 / max(dot(c1, c1), 1e-6), c2 / max(dot(c2, c2), 1e-6));
  vNormal = normalize(nMat * aNormal);
  gl_Position = uViewProj * wp;
}
`;

export const GLB_CAR_FRAG = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNormal;
in vec3 vLocalPos;
in vec2 vUv;

uniform sampler2D uBaseColorTex;
uniform sampler2D uMrTex;
uniform sampler2D uNormalTex;
uniform sampler2D uEmissiveTex;

uniform vec4 uBaseColorFactor;
uniform float uMetallicFactor;
uniform float uRoughnessFactor;
uniform vec3 uEmissiveFactor;
uniform float uClearcoat;
uniform float uClearcoatRoughness;
uniform float uNormalScale;
uniform int uHasNormalMap;
uniform int uBrakeBoost;
uniform int uIsTailLight;
uniform int uIsHeadLight;
uniform int uIsGlass;

uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
uniform float uBashSide;
uniform float uBashRim;

out vec4 outColor;
${COMMON_GLSL}

vec3 sampleCoastalEnv(vec3 r, vec3 sunDir, float rough) {
  float h = clamp(r.y, -1.0, 1.0);
  vec3 horizon = vec3(0.54, 0.72, 0.90);
  vec3 zenith = vec3(0.055, 0.28, 0.80);
  vec3 sky = mix(horizon, zenith, smoothstep(0.0, 0.65, max(h, 0.0)));
  float cloud = smoothstep(0.50, 0.86, sin(r.x * 5.2 + r.z * 3.1) * 0.5 + 0.5) * smoothstep(0.06, 0.35, h) * (1.0 - rough * 0.65);
  sky = mix(sky, vec3(1.42, 1.38, 1.30), cloud * 0.34);

  vec3 oceanRefl = vec3(0.02, 0.14, 0.28);
  vec3 groundRefl = vec3(0.18, 0.17, 0.15);
  vec3 lower = mix(oceanRefl, groundRefl, smoothstep(-0.35, 0.35, r.x));
  vec3 env = mix(lower, sky, smoothstep(-0.08, 0.06, h));

  float sunAmt = max(dot(r, sunDir), 0.0);
  float lobe = pow(max(sunAmt, 0.0), mix(180.0, 10.0, rough * rough));
  env += vec3(3.0, 2.7, 2.2) * lobe * (1.0 - rough * 0.6);
  return env;
}

vec3 perturbNormal(vec3 N, vec3 wp, vec2 uv, vec3 mapN, float scale) {
  vec3 dp1 = dFdx(wp);
  vec3 dp2 = dFdy(wp);
  vec2 duv1 = dFdx(uv);
  vec2 duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float m = max(dot(T, T), dot(B, B));
  if (m <= 1e-10) return N;
  float invmax = inversesqrt(m);
  mapN.xy *= scale;
  return safeNormalize(T * (mapN.x * invmax) + B * (mapN.y * invmax) + N * mapN.z, N);
}

void main() {
  vec4 bc = texture(uBaseColorTex, vUv) * uBaseColorFactor;
  vec4 mr = texture(uMrTex, vUv);
  float metallic = clamp(mr.b * uMetallicFactor, 0.0, 1.0);
  float rough = clamp(mr.g * uRoughnessFactor, 0.04, 1.0);

  vec3 N = safeNormalize(vNormal, vec3(0.0, 1.0, 0.0));
  if (!gl_FrontFacing) N = -N;
  if (uHasNormalMap == 1) {
    vec3 mapN = texture(uNormalTex, vUv).rgb * 2.0 - 1.0;
    N = perturbNormal(N, vWorldPos, vUv, mapN, uNormalScale);
  }

  vec3 L = safeNormalize(uSunDir, vec3(-0.5, 0.7, -0.5));
  vec3 V = safeNormalize(uCamPos - vWorldPos, vec3(0.0, 0.0, 1.0));
  vec3 H = safeNormalize(L + V, vec3(0.0, 1.0, 0.0));
  vec3 R = reflect(-V, N);

  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 0.001);
  float NdotH = max(dot(N, H), 0.0);

  vec3 f0 = mix(vec3(0.04), bc.rgb, metallic);
  float f = 1.0 - NdotV;
  float f5 = f * f * f * f * f;
  vec3 F = f0 + (max(vec3(1.0 - rough), f0) - f0) * f5;

  float a2 = max(rough * rough * rough * rough, 0.0015);
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159 * denom * denom + 1e-5);
  vec3 sunSpec = SUN_COLOR * D * F * NdotL * 0.45;

  vec3 diffuseCol = bc.rgb * (1.0 - metallic);
  float hemi = N.y * 0.5 + 0.5;
  vec3 ambient = diffuseCol * mix(GROUND_AMBIENT, SKY_AMBIENT, hemi) * 0.72;
  vec3 diffuse = diffuseCol * SUN_COLOR * NdotL * 1.02;

  vec3 envRefl = sampleCoastalEnv(R, L, rough) * F * (1.0 - rough * 0.55);
  vec3 ccRefl = vec3(0.0);
  if (uClearcoat > 0.01) {
    float ccF = 0.04 + 0.96 * f5;
    vec3 ccEnv = sampleCoastalEnv(R, L, uClearcoatRoughness);
    float ccH = pow(NdotH, mix(260.0, 24.0, uClearcoatRoughness));
    ccRefl = (ccEnv * ccF * 1.08 + SUN_COLOR * ccH * 0.85) * uClearcoat;
  }

  vec3 emissive = texture(uEmissiveTex, vUv).rgb * uEmissiveFactor;
  if (uIsTailLight == 1) {
    float boost = uBrakeBoost == 1 ? 3.2 : 0.95;
    emissive = max(emissive, vec3(0.95, 0.06, 0.02)) * boost;
  } else if (uIsHeadLight == 1) {
    emissive = max(emissive, vec3(1.0, 0.96, 0.88)) * 1.15;
  }

  vec3 lit = ambient + diffuse + sunSpec + envRefl + ccRefl + emissive;
  if (uBashRim > 0.005) {
    float sideEdge = smoothstep(0.08, 0.70, vLocalPos.x * uBashSide * 0.14);
    lit += vec3(1.65, 0.72, 0.14) * sideEdge * (0.35 + 0.65 * f5) * uBashRim * 0.80;
  }

  float dist = length(vWorldPos - uCamPos);
  lit = applyCoastalFog(lit, dist, uFogColor, 580.0);
  float outA = uIsGlass == 1 ? clamp(max(bc.a, 0.62) + f5 * 0.36, 0.0, 0.98) : 1.0;
  outColor = vec4(toDisplay(lit), outA);
}
`;

export const SHADOW_DEPTH_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform mat4 uLightVP;
uniform mat4 uModel;
void main() {
  gl_Position = uLightVP * (uModel * vec4(aPos, 1.0));
}
`;

export const SHADOW_DEPTH_FRAG = `#version 300 es
precision highp float;
void main() {}
`;

export const PCF_SHADOW_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
uniform mat4 uModel;
uniform mat4 uViewProj;
uniform mat4 uLightVP;
out vec4 vLightPos;
out vec2 vUv;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vLightPos = uLightVP * wp;
  vUv = aUv;
  gl_Position = uViewProj * wp;
}
`;

export const PCF_SHADOW_FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec4 vLightPos;
in vec2 vUv;
uniform sampler2D uShadowMap;
uniform float uAlpha;
out vec4 outColor;
void main() {
  if (vLightPos.w <= 1e-5) discard;
  vec3 proj = vLightPos.xyz / vLightPos.w;
  proj = proj * 0.5 + 0.5;
  if (proj.x <= 0.0 || proj.x >= 1.0 || proj.y <= 0.0 || proj.y >= 1.0 || proj.z <= 0.0 || proj.z >= 1.0) discard;

  vec2 texel = vec2(1.0 / 1024.0);
  float bias = 0.0035;
  float occ = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 suv = proj.xy + vec2(float(x), float(y)) * texel * 1.45;
      float d = texture(uShadowMap, suv).r;
      // Guard against mobile WebGL2 drivers returning 0.0 for unwritten/unsupported depth textures
      if (d > 0.001 && proj.z - bias > d) {
        occ += 1.0;
      }
    }
  }
  occ /= 9.0;

  vec2 q = abs((vUv - 0.5) * 2.0);
  float edgeFade = (1.0 - smoothstep(0.64, 0.99, q.x)) * (1.0 - smoothstep(0.72, 0.99, q.y));
  float a = clamp(occ * min(uAlpha, 0.48) * edgeFade, 0.0, 0.48);
  if (a < 0.008) discard;
  outColor = vec4(0.015, 0.025, 0.045, a);
}
`;
