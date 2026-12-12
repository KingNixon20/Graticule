/**
 * Tactile rotary potentiometers & step switches.
 * - Click + drag vertical to rotate
 * - Mouse wheel to step
 * - Double-click to reset to default
 */

export class Knob {
  /**
   * @param {HTMLElement} el
   * @param {object} opts
   * @param {number} opts.min
   * @param {number} opts.max
   * @param {number} opts.value
   * @param {number} [opts.default]
   * @param {boolean} [opts.log]
   * @param {number[]|string} [opts.steps]  discrete values
   * @param {(value:number, knob:Knob)=>void} [opts.onChange]
   */
  constructor(el, opts = {}) {
    this.el = el;
    this.min = opts.min ?? 0;
    this.max = opts.max ?? 1;
    this.log = opts.log ?? false;
    this.steps = opts.steps ?? null;
    this.onChange = opts.onChange ?? (() => {});
    this.default = opts.default ?? (this.steps ? opts.value : (this.min + this.max) / 2);

    if (this.steps) {
      this.stepIndex = this._nearestStepIndex(opts.value ?? this.default);
      this.value = this.steps[this.stepIndex];
    } else {
      this.value = opts.value ?? this.default;
    }

    this._dragging = false;
    this._startY = 0;
    this._startValue = 0;

    this._buildPointer();
    this._bind();
    this.updateVisual();
  }

  _buildPointer() {
    // Ensure pointer element
    let p = this.el.querySelector('.knob-pointer');
    if (!p) {
      p = document.createElement('div');
      p.className = 'knob-pointer';
      this.el.appendChild(p);
    }
    this.pointer = p;
  }

  _nearestStepIndex(v) {
    if (!this.steps) return 0;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < this.steps.length; i++) {
      const d = Math.abs(this.steps[i] - v);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  /** Map value → normalized 0..1 */
  _toNorm(v) {
    if (this.steps) {
      return this._nearestStepIndex(v) / (this.steps.length - 1);
    }
    if (this.log) {
      const lo = Math.log(this.min);
      const hi = Math.log(this.max);
      return (Math.log(v) - lo) / (hi - lo);
    }
    return (v - this.min) / (this.max - this.min);
  }

  /** Map normalized 0..1 → value */
  _fromNorm(n) {
    n = Math.min(Math.max(n, 0), 1);
    if (this.steps) {
      const idx = Math.round(n * (this.steps.length - 1));
      return this.steps[idx];
    }
    if (this.log) {
      const lo = Math.log(this.min);
      const hi = Math.log(this.max);
      return Math.exp(lo + n * (hi - lo));
    }
    return this.min + n * (this.max - this.min);
  }

  setValue(v, silent = false) {
    if (this.steps) {
      this.stepIndex = this._nearestStepIndex(v);
      this.value = this.steps[this.stepIndex];
    } else {
      this.value = Math.min(Math.max(v, this.min), this.max);
    }
    this.updateVisual();
    if (!silent) this.onChange(this.value, this);
  }

  updateVisual() {
    const n = this._toNorm(this.value);
    // -135deg .. +135deg
    const deg = -135 + n * 270;
    if (this.pointer) {
      this.pointer.style.transform = `translate(-50%, -100%) rotate(${deg}deg)`;
    }
  }

  _bind() {
    const el = this.el;

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this._dragging = true;
      this._startY = e.clientY;
      this._startNorm = this._toNorm(this.value);
      el.classList.add('dragging');
      el.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    el.addEventListener('pointermove', (e) => {
      if (!this._dragging) return;
      const dy = this._startY - e.clientY;
      // 200px full range
      let norm = this._startNorm + dy / 180;

      if (this.steps) {
        const idx = Math.round(norm * (this.steps.length - 1));
        const clamped = Math.min(Math.max(idx, 0), this.steps.length - 1);
        if (this.steps[clamped] !== this.value) {
          this.setValue(this.steps[clamped]);
        }
      } else {
        this.setValue(this._fromNorm(norm));
      }
    });

    const end = (e) => {
      if (!this._dragging) return;
      this._dragging = false;
      el.classList.remove('dragging');
      try { el.releasePointerCapture(e.pointerId); } catch (_) {}
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);

    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const dir = e.deltaY > 0 ? -1 : 1;
      this._nudge(dir);
    }, { passive: false });

    el.addEventListener('dblclick', () => {
      this.setValue(this.default);
    });
  }

  _nudge(dir) {
    if (this.steps) {
      const idx = Math.min(Math.max(this.stepIndex + dir, 0), this.steps.length - 1);
      if (idx !== this.stepIndex) this.setValue(this.steps[idx]);
    } else {
      const n = this._toNorm(this.value) + dir * 0.04;
      this.setValue(this._fromNorm(n));
    }
  }
}

/**
 * Multi-position switch (2/3/4/5-way). Values set via data-value on root,
 * buttons have data-val attributes.
 */
export class SelectorSwitch {
  constructor(el, onChange) {
    this.el = el;
    this.onChange = onChange ?? (() => {});
    this.value = el.dataset.value;

    el.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setValue(btn.dataset.val);
      });
    });
  }

  setValue(v, silent = false) {
    if (!v) return;
    this.value = v;
    this.el.dataset.value = v;
    this.el.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === v);
    });
    if (!silent) this.onChange(v);
  }
}

/**
 * Toggle switch (on/off lever).
 */
export class ToggleSwitch {
  constructor(el, onChange) {
    this.el = el;
    this.onChange = onChange ?? (() => {});
    this.on = el.dataset.on === 'true';

    el.addEventListener('click', () => {
      this.set(!this.on);
    });
  }

  set(on, silent = false) {
    this.on = !!on;
    this.el.dataset.on = this.on ? 'true' : 'false';
    if (!silent) this.onChange(this.on);
  }
}
