// @ts-check
import { RoadSpline } from './road.js';
import { buildChunkedWorld } from './chunks.js';
import { VehiclePhysics, CAR_DIMS } from './physics.js';
import { ChaseCamera } from './camera.js';
import { InputManager } from './input.js';
import { Renderer } from './renderer.js';
import { DebugHud } from './hud.js';

const FIXED_DT = 1 / 60;
const MAX_STEPS = 5;
/** @type {Array<'LOW' | 'MED' | 'HIGH' | 'ULTRA'>} */
const RES_MODES = ['LOW', 'MED', 'HIGH', 'ULTRA'];

function boot() {
  const canvas = /** @type {HTMLCanvasElement | null} */ (document.getElementById('game-canvas'));
  const errorBox = /** @type {HTMLElement | null} */ (document.getElementById('error-box'));
  const touchContainer = /** @type {HTMLElement | null} */ (document.getElementById('touch-controls'));
  const touchToggle = /** @type {HTMLButtonElement | null} */ (document.getElementById('touch-toggle'));
  const resToggle = /** @type {HTMLButtonElement | null} */ (document.getElementById('res-toggle'));
  const resetBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('btn-reset'));

  if (!canvas) return;

  const isTouchLike =
    window.matchMedia('(pointer: coarse)').matches ||
    navigator.maxTouchPoints > 0 ||
    window.innerWidth <= 900;

  /** @type {Renderer} */
  let renderer;
  const road = new RoadSpline(640);
  const worldData = buildChunkedWorld(road);
  const roadMeta = { loopLength: road.totalLength, startS: road.startS };
  const worldTotals = worldData.chunks.reduce(
    (acc, ch) => {
      acc.posts += ch.postCount;
      acc.lamps += ch.lampCount;
      acc.chevrons += ch.chevronCount;
      acc.boulders += ch.boulderCount;
      acc.foliageHi += ch.foliageHiCount;
      acc.foliageLo += ch.foliageLoCount;
      return acc;
    },
    { chunks: worldData.chunks.length, posts: 0, lamps: 0, chevrons: 0, boulders: 0, foliageHi: 0, foliageLo: 0 }
  );
  const car = new VehiclePhysics(road);
  const camera = new ChaseCamera(road);
  const input = new InputManager();
  const hud = new DebugHud();

  try {
    renderer = new Renderer(canvas, worldData, roadMeta, CAR_DIMS);
  } catch (err) {
    console.error(err);
    if (errorBox) {
      errorBox.hidden = false;
      errorBox.textContent = err instanceof Error ? err.message : String(err);
    }
    return;
  }

  // Quality tiers: LOW (0.75x) / MED (0.85x, mobile default) / HIGH (1.00x, desktop default) / ULTRA (1.25x + shadow map)
  const qParam = new URLSearchParams(window.location.search).get('quality')?.toUpperCase();
  let resIdx = qParam && RES_MODES.includes(/** @type {any} */ (qParam))
    ? RES_MODES.indexOf(/** @type {any} */ (qParam))
    : (isTouchLike ? 1 : 2);
  renderer.setResolutionMode(RES_MODES[resIdx]);
  if (resToggle) {
    resToggle.textContent = `Res: ${RES_MODES[resIdx]}`;
    resToggle.addEventListener('click', () => {
      resIdx = (resIdx + 1) % RES_MODES.length;
      const mode = RES_MODES[resIdx];
      renderer.setResolutionMode(mode);
      resToggle.textContent = `Res: ${mode}`;
      onResize();
    });
  }

  let contextLost = false;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    renderer.initGL();
    onResize();
  });

  if (touchContainer) {
    input.bindTouchControls(touchContainer);
    touchContainer.hidden = !isTouchLike;
    if (touchToggle) {
      touchToggle.setAttribute('aria-pressed', String(!touchContainer.hidden));
      touchToggle.addEventListener('click', () => {
        touchContainer.hidden = !touchContainer.hidden;
        touchToggle.setAttribute('aria-pressed', String(!touchContainer.hidden));
      });
    }
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      car.reset();
      input.clearBuffers();
      camera.reset(car.renderState, car.hintIndex);
    });
  }

  function onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const back = renderer.resize(w, h);
    camera.setAspect(back.width / Math.max(back.height, 1));
  }
  window.addEventListener('resize', onResize);
  onResize();

  camera.reset(car.renderState, car.hintIndex);

  const ctrl = { throttle: false, brake: false, steerDir: 0, bashDir: 0 };
  let lastTime = performance.now();
  const startTime = lastTime;
  let accumulator = 0;

  // @ts-ignore
  window.__HIT_AND_RIDE_DEBUG__ = {
    getState: () => ({
      speedKmh: car.getSpeedKmh(),
      steerDeg: -car.steerAngle * (180 / Math.PI),
      x: car.x,
      y: car.y,
      z: car.z,
      yaw: car.yaw,
      pitch: car.pitch,
      roll: car.roll,
      lateralOffset: car.lateralOffset,
      gearMode: car.gearMode,
      bashReady: car.getBashReadyFraction(),
      wheelClearance: car.wheels.map((w) => w.clearance),
      drawCalls: renderer.drawCalls,
      resMode: renderer.resLabel,
      resScale: renderer.resScale,
      canvasW: canvas.width,
      canvasH: canvas.height,
      chunks: { ...renderer.chunkStats },
      activeChunkId: Math.min(worldTotals.chunks - 1, Math.floor(car.hintIndex / worldData.perChunk)),
      pbrReady: renderer.pbrReady,
      pbrCount: renderer.pbrCount,
      glbStatus: renderer.glbStatus,
      glbError: renderer.glbError,
      pcfShadowSupported: renderer.pcfShadowSupported,
      shadowMode: renderer.shadowMode,
      props: worldTotals,
    }),
    setPoseForCapture: (sampleIdx, latOffset = 0, speedMs = 0) => {
      const idx = ((sampleIdx % road.sampleCount) + road.sampleCount) % road.sampleCount;
      car.x = road.px[idx] + road.rx[idx] * latOffset;
      car.z = road.pz[idx] + road.rz[idx] * latOffset;
      car.y = road.py[idx] + CAR_DIMS.restRideHeight;
      car.vy = 0;
      car.yaw = Math.atan2(-road.tx[idx], -road.tz[idx]);
      car.pitch = Math.asin(Math.max(-0.5, Math.min(0.5, road.ty[idx])));
      car.roll = 0;
      car.forwardSpeed = speedMs;
      car.hintIndex = idx;
      car.storePreviousState();
      car.updateRenderState(1);
      camera.reset(car.renderState, idx);
    },
  };

  /** @param {number} now */
  function frame(now) {
    requestAnimationFrame(frame);
    if (contextLost) return;

    const realDt = Math.min(Math.max((now - lastTime) / 1000, 0), 0.1);
    const elapsedSec = (now - startTime) * 0.001;
    lastTime = now;

    if (input.consumeReset()) {
      car.reset();
      input.clearBuffers();
      camera.reset(car.renderState, car.hintIndex);
    }

    accumulator += Math.min(realDt, FIXED_DT * MAX_STEPS);
    let steps = 0;
    while (accumulator >= FIXED_DT && steps < MAX_STEPS) {
      car.storePreviousState();
      input.sampleControls(car.simTime, ctrl);
      car.step(FIXED_DT, ctrl);

      if (car.events.bashTriggered !== 0) {
        camera.addTrauma(0.30);
        camera.addFovKick(3.2);
        renderer.spawnBashSparks(car.x, car.y, car.z, car.yaw, car.events.bashTriggered, car.forwardSpeed);
      }
      if (car.events.wallHitStrength > 0) {
        camera.addTrauma(car.events.wallHitStrength * 0.45);
      }
      accumulator -= FIXED_DT;
      steps++;
    }

    const alpha = accumulator / FIXED_DT;
    const renderCar = car.updateRenderState(alpha);
    camera.update(realDt, renderCar, car.getSpeedKmh(), car.lateralVel);
    renderer.render(camera, renderCar, elapsedSec, realDt);
    hud.update(realDt, now, car, renderer.drawCalls, renderer.resLabel, renderer.resScale, renderer.chunkStats, renderer.pbrCount);
  }

  requestAnimationFrame(frame);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
