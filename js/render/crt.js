/**
 * CRT phosphor renderer — P31 green persistence with bloom,
 * etched graticule, glass reflection, vignette.
 */

import { state } from '../core/state.js';

const PHOSPHOR = { r: 61, g: 255, b: 138 };

export class CRTRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });

    // Offscreen phosphor accumulation buffer
    this.phosphor = document.createElement('canvas');
    this.phosphor.width = canvas.width;
    this.phosphor.height = canvas.height;
    this.pctx = this.phosphor.getContext('2d');

    // Bloom buffer (downscaled blur)
    this.bloom = document.createElement('canvas');
    this.bloom.width = Math.floor(canvas.width / 4);
    this.bloom.height = Math.floor(canvas.height / 4);
    this.bctx = this.bloom.getContext('2d');

    // Trigger level indicator (dashed)
    this.showTrigLevel = false;
    this.trigLevelNorm = 0;

    this.warmup = 0; // 0..1 beam warm-up
    this.warmupActive = false;

    this._lastFrame = performance.now();
  }

  startWarmup() {
    this.warmup = 0;
    this.warmupActive = true;
  }

  setTriggerLevelIndicator(show, normY) {
    this.showTrigLevel = show;
    this.trigLevelNorm = normY;
    this._trigLevelUntil = performance.now() + 1800;
  }

  /**
   * @param {Float32Array|null} ch1  screen units -1..1 (up positive)
   * @param {Float32Array|null} ch2
   * @param {boolean} xyMode
   */
  render(ch1, ch2, xyMode) {
    const now = performance.now();
    const dt = Math.min((now - this._lastFrame) / 1000, 0.05);
    this._lastFrame = now;

    const W = this.canvas.width;
    const H = this.canvas.height;
    const pctx = this.pctx;

    // Warm-up: expand from dot to line
    if (this.warmupActive) {
      this.warmup = Math.min(1, this.warmup + dt * 1.1);
      if (this.warmup >= 1) this.warmupActive = false;
    }

    // Phosphor decay — exponential persistence (P31 medium-short)
    // Lighter fade: paint translucent black over buffer
    const decay = Math.pow(0.0008, dt); // ~0.08% remain after 1s... too aggressive
    // Better: fixed half-life ~80ms for trails
    const halfLife = 0.085;
    const fadeAlpha = 1 - Math.pow(0.5, dt / halfLife);

    pctx.globalCompositeOperation = 'source-over';
    pctx.fillStyle = `rgba(0, 8, 4, ${Math.min(fadeAlpha, 0.45)})`;
    pctx.fillRect(0, 0, W, H);

    // Draw new trace with additive phosphor
    pctx.globalCompositeOperation = 'lighter';

    const intensity = state.power ? state.intensity : 0;
    const focus = state.focus;
    // Focus 0 = blurry (thick glow), 1 = sharp thin line
    const lineWidth = 1.2 + (1 - focus) * 6;
    const glowAlpha = 0.25 + intensity * 0.75;

    if (state.power && intensity > 0.01) {
      const warmScale = this.warmupActive ? (0.15 + this.warmup * 0.85) : 1;

      if (xyMode && ch1 && ch2) {
        this._drawXY(pctx, ch1, ch2, lineWidth, glowAlpha, warmScale, W, H);
      } else {
        this._drawYT(pctx, ch1, ch2, lineWidth, glowAlpha, warmScale, W, H);
      }
    }

    pctx.globalCompositeOperation = 'source-over';

    // ---- Composite to main canvas ----
    const ctx = this.ctx;

    // CRT background
    ctx.fillStyle = state.power ? '#020804' : '#010402';
    ctx.fillRect(0, 0, W, H);

    if (state.power) {
      // Bloom: draw phosphor scaled down then upscaled
      this.bctx.clearRect(0, 0, this.bloom.width, this.bloom.height);
      this.bctx.filter = 'blur(2px)';
      this.bctx.drawImage(this.phosphor, 0, 0, this.bloom.width, this.bloom.height);
      this.bctx.filter = 'none';

      // Glow layer
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.35 + intensity * 0.4;
      ctx.drawImage(this.bloom, 0, 0, W, H);

      // Core phosphor
      ctx.globalAlpha = 1;
      ctx.drawImage(this.phosphor, 0, 0);

      // Extra intensity bloom pass
      if (intensity > 0.4) {
        ctx.globalAlpha = (intensity - 0.4) * 0.55;
        ctx.drawImage(this.bloom, 0, 0, W, H);
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }

    // Graticule
    this._drawGraticule(ctx, W, H);

    // Trigger level dashed line
    if (this.showTrigLevel && now < (this._trigLevelUntil || 0) && state.power && !xyMode) {
      this._drawTrigLevel(ctx, W, H);
    }

    // Beam-off soft dark
    if (!state.power) {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(0, 0, W, H);
    }
  }

  _drawGraticule(ctx, W, H) {
    const illum = state.scaleIllum;
    const powered = state.power;
    const a = powered ? 0.15 + illum * 0.55 : 0.04;

    // 10 x 8 major divisions
    const cols = 10;
    const rows = 8;
    const stepX = W / cols;
    const stepY = H / rows;

    ctx.save();

    // Sub-ticks first (minor)
    ctx.strokeStyle = `rgba(180, 220, 200, ${a * 0.28})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    // minor ticks every 0.2 div on center axes
    const cx = W / 2;
    const cy = H / 2;
    for (let i = 0; i <= cols * 5; i++) {
      const x = (i / (cols * 5)) * W;
      if (i % 5 !== 0) {
        ctx.moveTo(x, cy - 4);
        ctx.lineTo(x, cy + 4);
      }
    }
    for (let i = 0; i <= rows * 5; i++) {
      const y = (i / (rows * 5)) * H;
      if (i % 5 !== 0) {
        ctx.moveTo(cx - 4, y);
        ctx.lineTo(cx + 4, y);
      }
    }
    ctx.stroke();

    // Major grid
    ctx.strokeStyle = `rgba(180, 230, 200, ${a * 0.55})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < cols; i++) {
      const x = i * stepX;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
    }
    for (let j = 1; j < rows; j++) {
      const y = j * stepY;
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    ctx.stroke();

    // Border
    ctx.strokeStyle = `rgba(180, 230, 200, ${a * 0.7})`;
    ctx.lineWidth = 2;
    ctx.strokeRect(0.5, 0.5, W - 1, H - 1);

    // Center cross with more ticks
    ctx.strokeStyle = `rgba(200, 255, 220, ${a * 0.75})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, H);
    ctx.moveTo(0, cy);
    ctx.lineTo(W, cy);
    ctx.stroke();

    // Diamond / circle center marker
    ctx.beginPath();
    ctx.arc(cx, cy, 10, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  _drawTrigLevel(ctx, W, H) {
    // trigger.level is in volts; map using trigger source's volts/div
    const src = state.trigger.source === 'CH2' ? state.ch2 : state.ch1;
    const divScale = 4 * src.voltsPerDiv;
    const yNorm = state.trigger.level / divScale + src.position * 0.5;
    // screen: yNorm +1 = top? Our processChannel: negative voltage → negative y → bottom
    // canvas y: 0 top, H bottom. y = H/2 - yNorm * (H/2)
    const y = H / 2 - yNorm * (H / 2);

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 200, 80, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([10, 8]);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(255, 200, 80, 0.85)';
    ctx.font = '16px "IBM Plex Mono", monospace';
    ctx.fillText(`TRIG ${state.trigger.level >= 0 ? '+' : ''}${state.trigger.level.toFixed(2)}V`, 12, y - 8);
    ctx.restore();
  }

  _traceStyle(ctx, lineWidth, alpha, color) {
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.shadowColor = color;
    ctx.shadowBlur = lineWidth * 2;
  }

  _drawYT(pctx, ch1, ch2, lineWidth, glowAlpha, warmScale, W, H) {
    const mode = state.verticalMode;

    const mapY = (v) => H / 2 - v * (H / 2) * warmScale;
    const mapX = (i, n) => {
      // Horizontal position offset
      const hOff = state.hPosition * 0.5;
      return ((i / (n - 1)) + hOff) * W;
    };

    const draw = (data, color, channel) => {
      if (!data || data.length < 2) return;
      const n = data.length;
      pctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = mapX(i, n);
        const y = mapY(data[i]);
        if (i === 0) pctx.moveTo(x, y);
        else pctx.lineTo(x, y);
      }
      // Double stroke: wide glow + sharp core
      this._traceStyle(pctx, lineWidth * 2.2, glowAlpha * 0.35, color);
      pctx.stroke();
      this._traceStyle(pctx, lineWidth, glowAlpha, color);
      pctx.stroke();
      pctx.shadowBlur = 0;
      pctx.globalAlpha = 1;
    };

    const C1 = `rgb(${PHOSPHOR.r},${PHOSPHOR.g},${PHOSPHOR.b})`;
    const C2 = `rgb(80, 220, 255)`;
    const CADD = `rgb(180, 255, 160)`;

    if (mode === 'CH1' || mode === 'DUAL') {
      if (ch1) draw(ch1, C1, 1);
    }
    if (mode === 'CH2' || mode === 'DUAL') {
      if (ch2) draw(ch2, C2, 2);
    }
    if (mode === 'INVERT') {
      if (ch2) {
        const inv = new Float32Array(ch2.length);
        for (let i = 0; i < ch2.length; i++) inv[i] = -ch2[i];
        draw(inv, C2, 2);
      }
    }
    if (mode === 'ADD' && ch1 && ch2) {
      const n = Math.min(ch1.length, ch2.length);
      const add = new Float32Array(n);
      for (let i = 0; i < n; i++) add[i] = ch1[i] + ch2[i];
      draw(add, CADD, 1);
    }
  }

  _drawXY(pctx, ch1, ch2, lineWidth, glowAlpha, warmScale, W, H) {
    if (!ch1 || !ch2) return;
    const n = Math.min(ch1.length, ch2.length);
    if (n < 2) return;

    const cx = W / 2;
    const cy = H / 2;
    const rx = (W / 2) * warmScale;
    const ry = (H / 2) * warmScale;

    // processChannel already applied vertical position offsets
    pctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = cx + ch1[i] * rx;
      const y = cy - ch2[i] * ry;
      if (i === 0) pctx.moveTo(x, y);
      else pctx.lineTo(x, y);
    }

    const color = `rgb(${PHOSPHOR.r},${PHOSPHOR.g},${PHOSPHOR.b})`;
    this._traceStyle(pctx, lineWidth * 2.2, glowAlpha * 0.35, color);
    pctx.stroke();
    this._traceStyle(pctx, lineWidth, glowAlpha, color);
    pctx.stroke();
    pctx.shadowBlur = 0;
    pctx.globalAlpha = 1;
  }
}
