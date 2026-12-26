// @ts-check
/**
 * Action-mapped input manager supporting both Keyboard (WASD/Arrows + Q/E + R)
 * and multi-touch PointerEvent mobile controls with a discrete bash buffer.
 */

const BASH_BUFFER_WINDOW = 0.12; // seconds (120 ms buffer so quick taps never get dropped)

export class InputManager {
  constructor() {
    /** @type {Set<string>} */
    this.keys = new Set();

    // Active pointer IDs per touch action button for seamless multi-touch + slide steering
    this.touchCounts = {
      left: 0,
      right: 0,
      throttle: 0,
      brake: 0,
    };

    /** @type {Map<number, { action: string, el: HTMLElement }>} */
    this.activePointers = new Map();

    // Buffered discrete actions (game-time timestamps)
    this.bashPressedAt = -999;
    this.bashDir = 0; // -1 left, +1 right
    this.resetRequested = false;

    this.simTime = 0;

    /** @type {Array<() => void>} */
    this.cleanupFns = [];

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onBlur = this._onBlur.bind(this);

    window.addEventListener('keydown', this._onKeyDown, { passive: false });
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    this.cleanupFns.push(() => {
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
      window.removeEventListener('blur', this._onBlur);
    });
  }

  /** @param {KeyboardEvent} e */
  _onKeyDown(e) {
    const code = e.code;
    if (
      code === 'ArrowUp' || code === 'ArrowDown' ||
      code === 'ArrowLeft' || code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (code === 'KeyQ') {
        this.bashDir = -1;
        this.bashPressedAt = this.simTime;
      } else if (code === 'KeyE') {
        this.bashDir = 1;
        this.bashPressedAt = this.simTime;
      } else if (code === 'KeyR') {
        this.resetRequested = true;
      }
    }
    this.keys.add(code);
  }

  /** @param {KeyboardEvent} e */
  _onKeyUp(e) {
    this.keys.delete(e.code);
  }

  _onBlur() {
    this.keys.clear();
    for (const entry of this.activePointers.values()) {
      entry.el.classList.remove('active');
    }
    this.activePointers.clear();
    this.touchCounts.left = 0;
    this.touchCounts.right = 0;
    this.touchCounts.throttle = 0;
    this.touchCounts.brake = 0;
  }

  /**
   * Bind on-screen mobile touch controls using PointerEvent tracking.
   * Supports multi-touch (e.g. holding Gas + Steering + tapping Bash simultaneously)
   * and sliding thumb between Steer Left and Steer Right.
   * @param {HTMLElement} container
   */
  bindTouchControls(container) {
    const buttons = /** @type {NodeListOf<HTMLElement>} */ (container.querySelectorAll('[data-action]'));

    /** @param {number} id @param {HTMLElement | null} nextBtn */
    const setPointerTarget = (id, nextBtn) => {
      const prev = this.activePointers.get(id);
      if (prev && prev.el === nextBtn) return;

      if (prev) {
        this._decrementAction(prev.action);
        prev.el.classList.remove('active');
        this.activePointers.delete(id);
      }

      if (nextBtn) {
        const action = nextBtn.dataset.action || '';
        if (action === 'bashLeft') {
          this.bashDir = -1;
          this.bashPressedAt = this.simTime;
          nextBtn.classList.add('active');
          this.activePointers.set(id, { action, el: nextBtn });
        } else if (action === 'bashRight') {
          this.bashDir = 1;
          this.bashPressedAt = this.simTime;
          nextBtn.classList.add('active');
          this.activePointers.set(id, { action, el: nextBtn });
        } else if (action === 'reset') {
          this.resetRequested = true;
          nextBtn.classList.add('active');
          this.activePointers.set(id, { action, el: nextBtn });
        } else if (action in this.touchCounts) {
          this.touchCounts[/** @type {keyof typeof this.touchCounts} */ (action)]++;
          nextBtn.classList.add('active');
          this.activePointers.set(id, { action, el: nextBtn });
        }
      }
    };

    /** @param {PointerEvent} e */
    const onDown = (e) => {
      const target = /** @type {HTMLElement | null} */ (e.target instanceof Element ? e.target.closest('[data-action]') : null);
      if (!target) return;
      e.preventDefault();
      try { container.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      setPointerTarget(e.pointerId, target);
    };

    /** @param {PointerEvent} e */
    const onMove = (e) => {
      if (!this.activePointers.has(e.pointerId)) return;
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const btn = hit instanceof Element ? /** @type {HTMLElement | null} */ (hit.closest('[data-action]')) : null;
      // Only allow sliding between steering pads (left <-> right) so gas never drops carelessly
      const cur = this.activePointers.get(e.pointerId);
      if (cur && (cur.action === 'left' || cur.action === 'right')) {
        if (btn && (btn.dataset.action === 'left' || btn.dataset.action === 'right')) {
          setPointerTarget(e.pointerId, btn);
        }
      }
    };

    /** @param {PointerEvent} e */
    const onUp = (e) => {
      if (this.activePointers.has(e.pointerId)) {
        setPointerTarget(e.pointerId, null);
      }
    };

    for (const btn of buttons) {
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    container.addEventListener('pointerdown', onDown, { passive: false });
    container.addEventListener('pointermove', onMove, { passive: false });
    container.addEventListener('pointerup', onUp);
    container.addEventListener('pointercancel', onUp);

    this.cleanupFns.push(() => {
      container.removeEventListener('pointerdown', onDown);
      container.removeEventListener('pointermove', onMove);
      container.removeEventListener('pointerup', onUp);
      container.removeEventListener('pointercancel', onUp);
    });
  }

  /** @param {string} action */
  _decrementAction(action) {
    if (action in this.touchCounts) {
      const k = /** @type {keyof typeof this.touchCounts} */ (action);
      this.touchCounts[k] = Math.max(0, this.touchCounts[k] - 1);
    }
  }

  /**
   * Read consolidated control state for one fixed physics step.
   * @param {number} simTime - current game simulation time
   * @param {{ throttle: boolean, brake: boolean, steerDir: number, bashDir: number }} out
   */
  sampleControls(simTime, out) {
    this.simTime = simTime;
    const throttle =
      this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touchCounts.throttle > 0;
    const brake =
      this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchCounts.brake > 0;
    const left =
      this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touchCounts.left > 0;
    const right =
      this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touchCounts.right > 0;

    let steerDir = 0;
    if (left && !right) steerDir = -1;
    else if (right && !left) steerDir = 1;

    let bashDir = 0;
    if (simTime - this.bashPressedAt <= BASH_BUFFER_WINDOW) {
      bashDir = this.bashDir;
      this.bashPressedAt = -999; // consume once
    }

    out.throttle = throttle;
    out.brake = brake;
    out.steerDir = steerDir;
    out.bashDir = bashDir;
    return out;
  }

  consumeReset() {
    const r = this.resetRequested;
    this.resetRequested = false;
    return r;
  }

  clearBuffers() {
    this.bashPressedAt = -999;
    this.bashDir = 0;
    this.resetRequested = false;
  }

  dispose() {
    for (const fn of this.cleanupFns) fn();
    this.cleanupFns.length = 0;
  }
}
