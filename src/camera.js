// @ts-check
import { clamp, lerp, lerpAngle, expLerpFactor, mat4Create, mat4Perspective, mat4LookAt } from './math.js';

/**
 * Smooth rear chase camera with exponential lag, slope alignment,
 * road anti-clip guard, speed-driven FOV feel, and decaying trauma shake.
 */
export class ChaseCamera {
  /** @param {import('./road.js').RoadSpline} road */
  constructor(road) {
    this.road = road;
    this.proj = mat4Create();
    this.view = mat4Create();
    this.pos = new Float32Array(3);
    this.target = new Float32Array(3);
    this.roadSample = {
      index: 0,
      height: 0,
      lateral: 0,
      s: 0,
      nx: 0, ny: 1, nz: 0,
      tx: 0, ty: 0, tz: -1,
      rx: 1, rz: 0,
    };

    this.camYaw = 0;
    this.camPitch = 0;
    this.fovDeg = 58;
    this.aspect = 16 / 9;

    // Game-feel trauma shake (decays in real time, additive AFTER follow)
    this.trauma = 0;
    this.shakeTime = 0;
    this.fovKick = 0;
    this.camHintIdx = 0;
  }

  /** @param {number} amount */
  addTrauma(amount) {
    this.trauma = clamp(this.trauma + Math.max(0, amount), 0, 1);
  }

  /** @param {number} deg */
  addFovKick(deg) {
    this.fovKick = clamp(this.fovKick + deg, -6, 10);
  }

  /**
   * Snap camera behind car immediately (prevents slingshot on spawn/reset).
   * @param {{ x: number, y: number, z: number, yaw: number, pitch: number }} car
   * @param {number} hintIdx
   */
  reset(car, hintIdx) {
    this.camYaw = car.yaw;
    this.camPitch = car.pitch;
    this.fovDeg = 58;
    this.trauma = 0;
    this.fovKick = 0;
    this.camHintIdx = hintIdx;

    const dist = 7.4;
    const height = 3.08;
    this.pos[0] = car.x + Math.sin(this.camYaw) * dist;
    this.pos[1] = car.y + height - Math.sin(this.camPitch) * 2.2;
    this.pos[2] = car.z + Math.cos(this.camYaw) * dist;

    this.target[0] = car.x - Math.sin(car.yaw) * 7.5;
    this.target[1] = car.y + 1.05 + Math.sin(car.pitch) * 3.0;
    this.target[2] = car.z - Math.cos(car.yaw) * 7.5;
  }

  /** @param {number} aspect */
  setAspect(aspect) {
    this.aspect = Math.max(0.4, aspect);
  }

  /**
   * Update camera after physics interpolation.
   * @param {number} dt - real frame delta in seconds
   * @param {{ x: number, y: number, z: number, yaw: number, pitch: number, roadPitch: number }} car
   * @param {number} speedKmh
   * @param {number} lateralVel
   */
  update(dt, car, speedKmh, lateralVel) {
    const absSpeed = Math.abs(speedKmh);
    const speedT = clamp(absSpeed / 190, 0, 1);

    // Frame-rate-independent lag behind car heading so turns & side-bash swing smoothly
    this.camYaw = lerpAngle(this.camYaw, car.yaw, expLerpFactor(6.2, dt));
    this.camPitch = lerp(this.camPitch, car.roadPitch, expLerpFactor(5.0, dt));

    const backX = Math.sin(this.camYaw);
    const backZ = Math.cos(this.camYaw);
    const rightX = Math.cos(this.camYaw);
    const rightZ = -Math.sin(this.camYaw);

    // Pull back slightly at high speed for dramatic sense of velocity
    const followDist = lerp(7.2, 8.2, speedT);
    const followHeight = lerp(3.05, 2.75, speedT);
    const lateralLag = clamp(-lateralVel * 0.09, -0.85, 0.85);

    const desiredX = car.x + backX * followDist + rightX * lateralLag;
    let desiredY = car.y + followHeight - Math.sin(this.camPitch) * 2.4;
    const desiredZ = car.z + backZ * followDist + rightZ * lateralLag;

    const followAlpha = expLerpFactor(10.5, dt);
    this.pos[0] = lerp(this.pos[0], desiredX, followAlpha);
    this.pos[1] = lerp(this.pos[1], desiredY, expLerpFactor(8.0, dt));
    this.pos[2] = lerp(this.pos[2], desiredZ, followAlpha);

    // Prevent camera from dipping beneath road hills on crests
    const rs = this.road.sampleAtXZ(this.pos[0], this.pos[2], this.camHintIdx, this.roadSample);
    this.camHintIdx = rs.index;
    const minCamY = rs.height + 1.35;
    if (this.pos[1] < minCamY) {
      this.pos[1] = minCamY;
    }

    // Look ahead of the car so upcoming hills & curves are easy to read
    const fwdX = -Math.sin(car.yaw);
    const fwdZ = -Math.cos(car.yaw);
    const lookAhead = lerp(7.0, 12.0, speedT);
    const tX = car.x + fwdX * lookAhead;
    const tY = car.y + 0.95 + Math.sin(this.camPitch) * 4.5;
    const tZ = car.z + fwdZ * lookAhead;

    const lookAlpha = expLerpFactor(13.0, dt);
    this.target[0] = lerp(this.target[0], tX, lookAlpha);
    this.target[1] = lerp(this.target[1], tY, lookAlpha);
    this.target[2] = lerp(this.target[2], tZ, lookAlpha);

    // Speed FOV feel (58 deg rest -> 74 deg top speed) + brief side-bash kick
    this.fovKick = lerp(this.fovKick, 0, expLerpFactor(8.0, dt));
    const targetFov = lerp(58, 74, speedT * speedT * 0.75 + speedT * 0.25) + this.fovKick;
    this.fovDeg = lerp(this.fovDeg, targetFov, expLerpFactor(7.0, dt));

    // Trauma-based camera shake applied AFTER follow so follow never fights shake
    let sX = 0, sY = 0, roll = 0;
    if (this.trauma > 0.001) {
      this.trauma = Math.max(0, this.trauma - dt * 2.1);
      const shake = this.trauma * this.trauma;
      this.shakeTime += dt * 36.0;
      sX = Math.sin(this.shakeTime * 1.7) * 0.26 * shake;
      sY = Math.sin(this.shakeTime * 2.3 + 1.1) * 0.18 * shake;
      roll = Math.sin(this.shakeTime * 1.15) * 0.032 * shake;
    }

    const upX = rightX * Math.sin(roll);
    const upY = Math.cos(roll);
    const upZ = rightZ * Math.sin(roll);

    mat4Perspective(this.proj, this.fovDeg * Math.PI / 180, this.aspect, 0.25, 950.0);
    mat4LookAt(
      this.view,
      this.pos[0] + rightX * sX,
      this.pos[1] + sY,
      this.pos[2] + rightZ * sX,
      this.target[0] + rightX * sX * 0.4,
      this.target[1] + sY * 0.4,
      this.target[2] + rightZ * sX * 0.4,
      upX, upY, upZ
    );
  }
}
