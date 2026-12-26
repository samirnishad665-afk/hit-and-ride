// @ts-check
import { clamp, lerp, lerpAngle, expLerpFactor } from './math.js';
import { BARRIER_HALF_WIDTH } from './road.js';

/** Fixed vehicle dimensions in meters (shared with renderer so visual matches physics). */
export const CAR_DIMS = {
  chassisWidth: 1.70,
  chassisHeight: 0.72,
  chassisLength: 4.10,
  wheelRadius: 0.36,
  wheelWidth: 0.28,
  wheelBaseHalf: 1.32,   // front/rear axles at +-1.32 m (2.64 m wheelbase)
  trackHalf: 0.96,       // wheels protrude cleanly past +-0.85 m grey box chassis
  restRideHeight: 0.62,  // equilibrium distance from road surface to chassis center
  suspRestLen: 0.38,     // spring rest length (at rest ext = 0.24 m, equilibrium comp = 0.14 m)
  suspMaxComp: 0.24,     // bump stop compression
  suspMaxDroop: 0.24,    // max downward extension before wheel lifts off ground
};

const MAX_FWD_SPEED = 53.0;     // ~191 km/h top speed
const MAX_REV_SPEED = 12.5;     // ~45 km/h reverse
const ENGINE_ACCEL = 15.5;      // snappy 0-100 km/h in ~3.5 s (with mild speed falloff)
const BRAKE_DECEL = 28.0;       // strong braking to stop before reverse
const COAST_DRAG = 3.2;         // natural rolling deceleration when off pedals
const AERO_DRAG = 0.0042;       // v^2 drag shaping top speed

const REVERSE_HOLD_DELAY = 0.16; // brief pause at 0 km/h before shifting into reverse

// Side-bash tuning
const BASH_IMPULSE = 9.8;       // m/s lateral lunge velocity
const BASH_COOLDOWN = 0.55;     // s between bashes
const BASH_FWD_KICK = 2.0;      // subtle forward energy bump if moving forward
const BASH_LATERAL_DAMP = 6.2;  // exponential lateral decay (crisp ~0.35 s punch)

// Suspension tuning (mass-normalized spring-damper: 4 * 40 * 0.14 = 22.4 ~= GRAVITY)
const SUSP_K = 40.0;
const SUSP_C = 7.4;
const GRAVITY = 22.0;           // slightly snappy game gravity over hill crests

// Progressive manual steering (ZERO auto-steering assist!)
const TAP_WINDOW = 0.12;        // first 120 ms of holding = gentle 2-4 deg turn zone
const TAP_MAX_DEG = 4.0;        // wheel angle reached at end of short tap window
const FULL_LOCK_HOLD = 0.68;    // seconds held to reach full steering lock
const FULL_LOCK_DEG = 28.0;     // max wheel steer angle at low speed
const HIGH_SPEED_LOCK_FACTOR = 0.62; // taper max angle slightly at 190 km/h for control

/**
 * Helper to create a clean road query output struct (reused, zero GC).
 */
function makeRoadSample() {
  return {
    index: 0,
    height: 0,
    lateral: 0,
    s: 0,
    nx: 0, ny: 1, nz: 0,
    tx: 0, ty: 0, tz: -1,
    rx: 1, rz: 0,
  };
}

export class VehiclePhysics {
  /** @param {import('./road.js').RoadSpline} road */
  constructor(road) {
    this.road = road;
    this.roadSample = makeRoadSample();
    this.wheelSample = makeRoadSample();

    /** @type {Array<{ lx: number, lz: number, steer: boolean, anchorOffsetY: number, worldX: number, worldZ: number, roadY: number, localY: number, clearance: number, comp: number, prevComp: number, prevLocalY: number, prevClearance: number }>} */
    this.wheels = [
      { lx: -CAR_DIMS.trackHalf, lz: -CAR_DIMS.wheelBaseHalf, steer: true, anchorOffsetY: -0.02, worldX: 0, worldZ: 0, roadY: 0, localY: -0.26, clearance: 0, comp: 0.14, prevComp: 0.14, prevLocalY: -0.26, prevClearance: 0 }, // FL
      { lx: CAR_DIMS.trackHalf, lz: -CAR_DIMS.wheelBaseHalf, steer: true, anchorOffsetY: -0.02, worldX: 0, worldZ: 0, roadY: 0, localY: -0.26, clearance: 0, comp: 0.14, prevComp: 0.14, prevLocalY: -0.26, prevClearance: 0 },  // FR
      { lx: -CAR_DIMS.trackHalf, lz: CAR_DIMS.wheelBaseHalf, steer: false, anchorOffsetY: -0.02, worldX: 0, worldZ: 0, roadY: 0, localY: -0.26, clearance: 0, comp: 0.14, prevComp: 0.14, prevLocalY: -0.26, prevClearance: 0 },  // RL
      { lx: CAR_DIMS.trackHalf, lz: CAR_DIMS.wheelBaseHalf, steer: false, anchorOffsetY: -0.02, worldX: 0, worldZ: 0, roadY: 0, localY: -0.26, clearance: 0, comp: 0.14, prevComp: 0.14, prevLocalY: -0.26, prevClearance: 0 },   // RR
    ];

    // Pre-allocated snapshot for render interpolation
    this.prev = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, steerAngle: 0, spinAngle: 0 };
    this.renderState = {
      x: 0, y: 0, z: 0,
      yaw: 0, pitch: 0, roll: 0,
      steerAngle: 0, spinAngle: 0,
      brakeActive: false, bashFlash: 0, bashSide: 1,
      roadY: 0, roadPitch: 0, roadRoll: 0, roadIndex: 0,
      wheels: this.wheels.map((w) => ({
        lx: w.lx,
        localY: w.localY,
        lz: w.lz,
        steer: w.steer,
        clearance: w.clearance,
      })),
    };

    // Pending event signals read by camera / game-feel each frame
    this.events = {
      bashTriggered: 0, // -1 left, +1 right, 0 none
      wallHitStrength: 0,
    };

    this.reset();
  }

  reset() {
    const start = this.road.getStartPose();
    this.x = start.x;
    this.z = start.z;
    this.y = start.y + CAR_DIMS.restRideHeight;
    this.vy = 0;
    this.yaw = start.yaw;
    this.pitch = start.pitch;
    this.pitchVel = 0;
    this.roll = 0;
    this.rollVel = 0;

    this.forwardSpeed = 0; // signed m/s (+ forward, - reverse)
    this.lateralVel = 0;   // m/s side-bash / slip velocity along local right
    this.steerAngle = 0;   // radians (+ left, - right)
    this.steerHoldDir = 0;
    this.steerHoldTime = 0;
    this.spinAngle = 0;

    this.reverseHoldTimer = 0;
    this.gearMode = 'FWD'; // 'FWD' | 'BRK' | 'REV'
    this.brakeActive = false;

    this.bashCooldown = 0;
    this.bashFlash = 0;
    this.bashSide = 1;
    this.simTime = 0;
    this.hintIndex = start.index;
    this.lateralOffset = 0;

    // Sample road and seat wheels cleanly on reset (prevents interpolation smear!)
    this.road.sampleAtXZ(this.x, this.z, this.hintIndex, this.roadSample);
    this.roadY = this.roadSample.height;
    this.roadPitch = start.pitch;
    this.roadRoll = 0;
    this._updateWheelGround(0, true);
    this.storePreviousState();
    this.updateRenderState(1);
  }

  storePreviousState() {
    this.prev.x = this.x;
    this.prev.y = this.y;
    this.prev.z = this.z;
    this.prev.yaw = this.yaw;
    this.prev.pitch = this.pitch;
    this.prev.roll = this.roll;
    this.prev.steerAngle = this.steerAngle;
    this.prev.spinAngle = this.spinAngle;
    for (let i = 0; i < 4; i++) {
      this.wheels[i].prevLocalY = this.wheels[i].localY;
      this.wheels[i].prevClearance = this.wheels[i].clearance;
    }
  }

  /**
   * Fixed-timestep physics update.
   * @param {number} dt - constant physics delta (1/60 s)
   * @param {{ throttle: boolean, brake: boolean, steerDir: number, bashDir: number }} ctrl
   */
  step(dt, ctrl) {
    this.simTime += dt;
    this.events.bashTriggered = 0;
    this.events.wallHitStrength = 0;

    if (this.bashCooldown > 0) this.bashCooldown = Math.max(0, this.bashCooldown - dt);
    if (this.bashFlash > 0) this.bashFlash = Math.max(0, this.bashFlash - dt * 5.2);

    // 1. Progressive manual steering (short tap = 2-4 deg, holding ramps sharper)
    const desiredDir = ctrl.steerDir; // -1 left? Let's standardize: -1 = left key (A), +1 = right key (D)
    // Remember: positive steerAngle = CCW (+Y) = turn LEFT; negative steerAngle = turn RIGHT
    if (desiredDir !== 0) {
      if (desiredDir === this.steerHoldDir) {
        this.steerHoldTime = Math.min(FULL_LOCK_HOLD, this.steerHoldTime + dt);
      } else {
        this.steerHoldDir = desiredDir;
        this.steerHoldTime = dt;
      }

      const speedRatio = clamp(Math.abs(this.forwardSpeed) / MAX_FWD_SPEED, 0, 1);
      const speedTaper = lerp(1.0, HIGH_SPEED_LOCK_FACTOR, speedRatio);
      const maxDeg = FULL_LOCK_DEG * speedTaper;

      let deg = 0;
      if (this.steerHoldTime <= TAP_WINDOW) {
        // Gentle micro-steer zone for short taps (2-4 deg wheel angle)
        deg = (this.steerHoldTime / TAP_WINDOW) * TAP_MAX_DEG;
      } else {
        const u = clamp((this.steerHoldTime - TAP_WINDOW) / (FULL_LOCK_HOLD - TAP_WINDOW), 0, 1);
        deg = TAP_MAX_DEG + (maxDeg - TAP_MAX_DEG) * Math.pow(u, 1.35);
      }

      const targetSteerRad = -desiredDir * (deg * Math.PI / 180);
      this.steerAngle = lerp(this.steerAngle, targetSteerRad, expLerpFactor(32.0, dt));
    } else {
      this.steerHoldDir = 0;
      this.steerHoldTime = 0;
      // Wheel self-centers when released (NOT road auto-steer!)
      this.steerAngle = lerp(this.steerAngle, 0, expLerpFactor(14.0, dt));
      if (Math.abs(this.steerAngle) < 0.0005) this.steerAngle = 0;
    }

    // 2. Throttle / Brake-to-stop / Reverse state machine
    this.brakeActive = false;
    let longAccel = 0;

    if (ctrl.throttle && !ctrl.brake) {
      if (this.forwardSpeed < -0.5) {
        // Pressing gas while reversing brakes to a stop first
        longAccel = BRAKE_DECEL;
        this.brakeActive = true;
        this.gearMode = 'BRK';
        this.reverseHoldTimer = 0;
      } else {
        const topFactor = clamp(1 - (this.forwardSpeed / MAX_FWD_SPEED) * 0.45, 0.35, 1.0);
        longAccel = ENGINE_ACCEL * topFactor - AERO_DRAG * this.forwardSpeed * this.forwardSpeed;
        this.gearMode = 'FWD';
        this.reverseHoldTimer = 0;
      }
    } else if (ctrl.brake && !ctrl.throttle) {
      if (this.forwardSpeed > 0.5) {
        longAccel = -BRAKE_DECEL;
        this.brakeActive = true;
        this.gearMode = 'BRK';
        this.reverseHoldTimer = 0;
      } else {
        // Stopped (or nearly stopped): brief hold before engaging reverse
        this.reverseHoldTimer += dt;
        if (this.forwardSpeed > -0.05 && this.reverseHoldTimer < REVERSE_HOLD_DELAY) {
          this.forwardSpeed = 0;
          longAccel = 0;
          this.brakeActive = true;
          this.gearMode = 'BRK';
        } else {
          const revFactor = clamp(1 - Math.abs(this.forwardSpeed) / MAX_REV_SPEED, 0, 1);
          longAccel = -ENGINE_ACCEL * 0.65 * revFactor;
          this.gearMode = 'REV';
        }
      }
    } else {
      this.reverseHoldTimer = 0;
      if (Math.abs(this.forwardSpeed) < 0.08) {
        this.forwardSpeed = 0;
        this.gearMode = 'FWD';
      } else {
        const drag = COAST_DRAG + AERO_DRAG * this.forwardSpeed * this.forwardSpeed;
        longAccel = -Math.sign(this.forwardSpeed) * drag;
        this.gearMode = this.forwardSpeed < 0 ? 'REV' : 'FWD';
      }
    }

    // Gentle hill gravity slope pull along travel direction
    longAccel -= Math.sin(this.roadPitch) * 3.8;

    this.forwardSpeed += longAccel * dt;
    // Clamp coast drag crossing zero cleanly
    if (!ctrl.throttle && !ctrl.brake && Math.abs(this.forwardSpeed) < 0.12) {
      this.forwardSpeed = 0;
    }
    this.forwardSpeed = clamp(this.forwardSpeed, -MAX_REV_SPEED, MAX_FWD_SPEED);

    // 3. Side-Bash / Ram impulse (left = -1, right = +1)
    if (ctrl.bashDir !== 0 && this.bashCooldown <= 0) {
      this.lateralVel += ctrl.bashDir * BASH_IMPULSE;
      if (this.forwardSpeed > 4.0) {
        this.forwardSpeed = Math.min(MAX_FWD_SPEED, this.forwardSpeed + BASH_FWD_KICK);
      }
      this.bashCooldown = BASH_COOLDOWN;
      this.bashFlash = 1.0;
      this.bashSide = ctrl.bashDir;
      // Snappy body roll kick opposite the bash lunge (weight transfer feel)
      this.rollVel += ctrl.bashDir * 2.8;
      this.events.bashTriggered = ctrl.bashDir;
    }

    // Decay lateral velocity from side-bash smoothly via tire grip
    this.lateralVel *= Math.exp(-BASH_LATERAL_DAMP * dt);
    if (Math.abs(this.lateralVel) < 0.02) this.lateralVel = 0;

    // 4. Kinematic bicycle steering integration (ZERO auto-steering!)
    const wheelbase = CAR_DIMS.wheelBaseHalf * 2.0;
    const yawRate = (this.forwardSpeed / wheelbase) * Math.tan(this.steerAngle);
    this.yaw += yawRate * dt;

    // Local forward (-sin(yaw), -cos(yaw)) and local right (cos(yaw), -sin(yaw))
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    this.x += (fwdX * this.forwardSpeed + rightX * this.lateralVel) * dt;
    this.z += (fwdZ * this.forwardSpeed + rightZ * this.lateralVel) * dt;

    // Spin wheels proportionally to forward speed (negative Rx rotates top forward toward -Z)
    this.spinAngle -= (this.forwardSpeed / CAR_DIMS.wheelRadius) * dt;

    // 5. Road surface tracking & physical outer curb barrier containment (no steering assist!)
    const rs = this.road.sampleAtXZ(this.x, this.z, this.hintIndex, this.roadSample);
    this.hintIndex = rs.index;
    this.roadY = rs.height;
    this.lateralOffset = rs.lateral;

    const minLat = -7.32 + (CAR_DIMS.trackHalf + CAR_DIMS.wheelWidth * 0.5); // flush with left Jersey wall
    const maxLat = 8.10 - (CAR_DIMS.trackHalf + CAR_DIMS.wheelWidth * 0.5);  // flush with right W-beam guardrail
    if (rs.lateral < minLat || rs.lateral > maxLat) {
      const side = rs.lateral > maxLat ? 1 : -1;
      const limit = side > 0 ? maxLat : minLat;
      const excess = (rs.lateral - limit) * side;
      this.x -= rs.rx * side * excess;
      this.z -= rs.rz * side * excess;

      // Bounce lateral velocity component away from the guardrail & preserve tangent speed
      const vx = fwdX * this.forwardSpeed + rightX * this.lateralVel;
      const vz = fwdZ * this.forwardSpeed + rightZ * this.lateralVel;
      const vNorm = vx * rs.rx + vz * rs.rz;
      if (vNorm * side > 0) {
        const hitMag = Math.abs(vNorm);
        const bounce = -vNorm * 1.32;
        const nvx = vx + rs.rx * bounce;
        const nvz = vz + rs.rz * bounce;
        // Project back onto car's local forward/lateral without overriding player's yaw!
        this.forwardSpeed = (nvx * fwdX + nvz * fwdZ) * 0.90;
        this.lateralVel = (nvx * rightX + nvz * rightZ) * 0.65 - side * 1.1;
        this.rollVel -= side * clamp(hitMag * 0.14, 0, 1.5);
        this.events.wallHitStrength = clamp(hitMag / 14.0, 0.15, 0.85);
      }
      this.lateralOffset = limit;
    }

    // Approximate road pitch & roll aligned with the car's current heading
    const slopeFwd = rs.tx * fwdX + rs.tz * fwdZ;
    this.roadPitch = Math.asin(clamp(rs.ty * slopeFwd, -0.5, 0.5));
    const slopeRight = rs.tx * rightX + rs.tz * rightZ;
    this.roadRoll = -Math.asin(clamp(rs.ty * slopeRight, -0.4, 0.4));

    // 6. 4-corner spring-damper suspension grounded on hills
    this._updateWheelGround(dt, false);

    // Subtle chassis squat/dive/roll torque from longitudinal acceleration & turning
    const accelPitchTorque = clamp(-longAccel * 0.022, -0.45, 0.45);
    const turnRollTorque = clamp(-yawRate * this.forwardSpeed * 0.030, -1.3, 1.3);
    this.pitchVel += accelPitchTorque * dt * 10.0;
    this.rollVel += turnRollTorque * dt * 5.0;
  }

  /**
   * Sample road elevation directly beneath each of the 4 wheel corners,
   * apply spring-damper forces to chassis (y, pitch, roll), and position each
   * wheel slab visually without clipping below the asphalt.
   * @param {number} dt
   * @param {boolean} snap
   */
  _updateWheelGround(dt, snap) {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const cr = Math.cos(this.roll), sr = Math.sin(this.roll);

    let netForceY = -GRAVITY;
    let netTorquePitch = 0;
    let netTorqueRoll = 0;

    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      // Horizontal world position of this wheel corner
      const wx = this.x + w.lx * cy + w.lz * sy;
      const wz = this.z - w.lx * sy + w.lz * cy;
      w.worldX = wx;
      w.worldZ = wz;

      const ws = this.road.sampleAtXZ(wx, wz, this.hintIndex, this.wheelSample);
      w.roadY = ws.height;

      // Anchor point Y offset relative to chassis center under current pitch/roll
      const anchorRelY = w.lx * cp * sr + w.anchorOffsetY * cp * cr - w.lz * sp;
      const anchorWorldY = this.y + anchorRelY;

      const targetHubY = ws.height + CAR_DIMS.wheelRadius;
      const suspExt = anchorWorldY - targetHubY; // distance from anchor down to ground-resting hub
      const rawComp = CAR_DIMS.suspRestLen - suspExt;

      if (snap) {
        w.comp = clamp(rawComp, 0, CAR_DIMS.suspMaxComp);
        w.prevComp = w.comp;
        w.localY = -CAR_DIMS.suspRestLen + w.anchorOffsetY + w.comp;
        w.clearance = 0;
        continue;
      }

      const comp = Math.max(0, rawComp);
      const compVel = clamp((comp - w.prevComp) / dt, -8.0, 8.0);
      w.prevComp = comp;
      w.comp = comp;

      // One-way spring damper (pushes up when compressed, zero pull-down when airborne)
      let force = 0;
      if (comp > 0) {
        force = Math.max(0, SUSP_K * comp + SUSP_C * compVel);
        // Bump-stop stiffening past max compression
        if (comp > CAR_DIMS.suspMaxComp) {
          force += (comp - CAR_DIMS.suspMaxComp) * 320.0;
        }
      }

      netForceY += force;
      // Front wheel (lz < 0) pushing up pitches nose UP (+pitch): torque = -lz * force
      netTorquePitch += (-w.lz) * force * 0.42;
      // Right wheel (lx > 0) pushing up rolls right side UP (+roll): torque = lx * force
      netTorqueRoll += w.lx * force * 0.72;

      // Visual wheel hub Y: rests firmly on asphalt unless anchor lifts past max droop
      const maxDroopY = anchorWorldY - (CAR_DIMS.suspRestLen + CAR_DIMS.suspMaxDroop);
      const hubWorldY = Math.max(targetHubY, maxDroopY);
      const clearance = Math.max(0, (hubWorldY - CAR_DIMS.wheelRadius) - ws.height);
      w.clearance = clearance;

      // Express visual hub offset in chassis-local Y so wheels track hills accurately
      w.localY = clamp(
        (hubWorldY - anchorWorldY) + w.anchorOffsetY,
        w.anchorOffsetY - (CAR_DIMS.suspRestLen + CAR_DIMS.suspMaxDroop),
        w.anchorOffsetY - (CAR_DIMS.suspRestLen - CAR_DIMS.suspMaxComp)
      );
    }

    if (snap) return;

    // Integrate vertical bounce, pitch, and roll with mild damping
    this.vy += netForceY * dt;
    this.vy *= Math.exp(-0.8 * dt);
    this.y += this.vy * dt;

    // Hard chassis belly floor guard (never sinks below road)
    const minChassisY = this.roadY + CAR_DIMS.wheelRadius + 0.08;
    if (this.y < minChassisY) {
      this.y = minChassisY;
      if (this.vy < 0) this.vy *= -0.1;
    }

    // Damped pitch/roll springs pulling mildly toward rest level relative to slope
    this.pitchVel += (netTorquePitch - this.pitchVel * 11.5) * dt;
    this.rollVel += (netTorqueRoll - this.rollVel * 10.5) * dt;
    this.pitch = clamp(this.pitch + this.pitchVel * dt, -0.35, 0.35);
    this.roll = clamp(this.roll + this.rollVel * dt, -0.26, 0.26);
  }

  /**
   * Compute render-interpolated state between prev and current fixed tick.
   * @param {number} alpha - fraction in [0, 1]
   */
  updateRenderState(alpha) {
    const r = this.renderState;
    r.x = lerp(this.prev.x, this.x, alpha);
    r.y = lerp(this.prev.y, this.y, alpha);
    r.z = lerp(this.prev.z, this.z, alpha);
    r.yaw = lerpAngle(this.prev.yaw, this.yaw, alpha);
    r.pitch = lerp(this.prev.pitch, this.pitch, alpha);
    r.roll = lerp(this.prev.roll, this.roll, alpha);
    r.steerAngle = lerp(this.prev.steerAngle, this.steerAngle, alpha);
    r.spinAngle = lerp(this.prev.spinAngle, this.spinAngle, alpha);
    r.brakeActive = this.brakeActive;
    r.bashFlash = this.bashFlash;
    r.bashSide = this.bashSide;
    r.roadY = this.roadY;
    r.roadPitch = this.roadPitch;
    r.roadRoll = this.roadRoll;
    r.roadIndex = this.hintIndex;
    for (let i = 0; i < 4; i++) {
      r.wheels[i].localY = lerp(this.wheels[i].prevLocalY, this.wheels[i].localY, alpha);
      r.wheels[i].clearance = lerp(this.wheels[i].prevClearance, this.wheels[i].clearance, alpha);
    }
    return r;
  }

  getSpeedKmh() {
    return this.forwardSpeed * 3.6;
  }

  getBashReadyFraction() {
    return clamp(1 - this.bashCooldown / BASH_COOLDOWN, 0, 1);
  }
}
