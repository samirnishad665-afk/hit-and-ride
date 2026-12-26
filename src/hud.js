// @ts-check
/**
 * Minimal throttled (~15 Hz) debug HUD with cached strings to avoid DOM churn.
 * Displays FPS, draw calls, res scale, speed (km/h), mode, steer angle, bash, and wheel clearances.
 */
export class DebugHud {
  constructor() {
    this.fpsEl = /** @type {HTMLElement} */ (document.getElementById('hud-fps'));
    this.speedEl = /** @type {HTMLElement} */ (document.getElementById('hud-speed'));
    this.modeEl = /** @type {HTMLElement} */ (document.getElementById('hud-mode'));
    this.steerEl = /** @type {HTMLElement} */ (document.getElementById('hud-steer'));
    this.bashFillEl = /** @type {HTMLElement} */ (document.getElementById('hud-bash-fill'));
    this.bashTextEl = /** @type {HTMLElement} */ (document.getElementById('hud-bash-text'));

    this.wheelEls = [
      /** @type {HTMLElement} */ (document.getElementById('w-fl')),
      /** @type {HTMLElement} */ (document.getElementById('w-fr')),
      /** @type {HTMLElement} */ (document.getElementById('w-rl')),
      /** @type {HTMLElement} */ (document.getElementById('w-rr')),
    ];
    this.dotEls = [
      /** @type {HTMLElement} */ (document.getElementById('d-fl')),
      /** @type {HTMLElement} */ (document.getElementById('d-fr')),
      /** @type {HTMLElement} */ (document.getElementById('d-rl')),
      /** @type {HTMLElement} */ (document.getElementById('d-rr')),
    ];
    this.labels = ['FL', 'FR', 'RL', 'RR'];

    this.cache = {
      fps: '', speed: '', mode: '', steer: '', bash: '', scale: '',
      w: ['', '', '', ''],
      air: ['', '', '', ''],
    };

    this.accumTime = 0;
    this.frameCount = 0;
    this.fps = 60;
    this.frameMs = 16.6;
    this.lastUpdate = 0;
  }

  /**
   * @param {number} realDt
   * @param {number} nowMs
   * @param {import('./physics.js').VehiclePhysics} car
   * @param {number} drawCalls
   * @param {string} resLabel
   * @param {number} resScale
   * @param {{ near: number, mid: number, culled: number }} chunkStats
   * @param {number} pbrCount
   */
  update(realDt, nowMs, car, drawCalls, resLabel, resScale, chunkStats, pbrCount) {
    this.accumTime += realDt;
    this.frameCount++;

    if (nowMs - this.lastUpdate < 66) return;
    this.lastUpdate = nowMs;

    if (this.accumTime > 0.05) {
      this.fps = Math.round(this.frameCount / this.accumTime);
      this.frameMs = (this.accumTime / this.frameCount) * 1000;
      this.accumTime = 0;
      this.frameCount = 0;
    }

    const pbrTag = pbrCount < 12 ? ` · PBR ${pbrCount}/12` : '';
    const fpsText = `${this.fps} FPS (${this.frameMs.toFixed(1)}ms) · ${drawCalls} DC · C ${chunkStats.near}/${chunkStats.mid}/${chunkStats.culled} · ${resLabel} ${resScale.toFixed(2)}x${pbrTag}`;
    if (fpsText !== this.cache.fps) {
      this.cache.fps = fpsText;
      this.fpsEl.textContent = fpsText;
    }

    const speedText = String(Math.round(Math.abs(car.getSpeedKmh())));
    if (speedText !== this.cache.speed) {
      this.cache.speed = speedText;
      this.speedEl.textContent = speedText;
    }

    if (car.gearMode !== this.cache.mode) {
      this.cache.mode = car.gearMode;
      this.modeEl.textContent = car.gearMode;
      this.modeEl.dataset.mode = car.gearMode;
    }

    const steerDeg = -car.steerAngle * (180 / Math.PI);
    const sign = Math.abs(steerDeg) < 0.05 ? '' : steerDeg > 0 ? 'R ' : 'L ';
    const steerText = `STEER ${sign}${Math.abs(steerDeg).toFixed(1)}°`;
    if (steerText !== this.cache.steer) {
      this.cache.steer = steerText;
      this.steerEl.textContent = steerText;
    }

    const bashReady = car.getBashReadyFraction();
    const scaleStr = bashReady.toFixed(2);
    if (scaleStr !== this.cache.scale) {
      this.cache.scale = scaleStr;
      this.bashFillEl.style.transform = `scaleX(${scaleStr})`;
    }
    const readyFlag = bashReady >= 0.999 ? '1' : '0';
    if (readyFlag !== this.cache.bash) {
      this.cache.bash = readyFlag;
      this.bashTextEl.textContent = readyFlag === '1' ? 'BASH READY' : 'BASH CD';
      this.bashTextEl.dataset.ready = readyFlag;
    }

    for (let i = 0; i < 4; i++) {
      const cm = car.wheels[i].clearance * 100;
      const wText = `${this.labels[i]} ${cm.toFixed(1)}cm`;
      if (wText !== this.cache.w[i]) {
        this.cache.w[i] = wText;
        this.wheelEls[i].textContent = wText;
      }
      const airFlag = cm > 1.5 ? '1' : '0';
      if (airFlag !== this.cache.air[i]) {
        this.cache.air[i] = airFlag;
        this.dotEls[i].dataset.air = airFlag;
      }
    }
  }
}
