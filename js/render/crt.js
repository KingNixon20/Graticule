/**
 * CRT phosphor renderer — P31 green persistence with bloom,
 * etched graticule, glass reflection, scan rotation, cursors.
 */

import { state } from '../core/state.js';

const PHOSPHOR = { r: 61, g: 255, b: 138 };

export class CRTRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });

    this.phosphor = document.createElement('canvas');
    this.phosphor.width = canvas.width;
    this.phosphor.height = canvas.height;
    this.pctx = this.phosphor.getContext('2d');

    this.bloom = document.createElement('canvas');
    this.bloom.width = Math.floor(canvas.width / 4);
    this.bloom.height = Math.floor(canvas.height / 4);
    this.bctx = this.bloom.getContext('2d');

    this.showTrigLevel = false;
    this.trigLevelNorm = 0;

    this.warmup = 0;
    this.warmupActive = false;

    this._lastFrame = performance.now();

    // Cursor drag
    this._dragCursor = null;
    canvas.addEventListener('pointerdown', (e) => this._onCursorDown(e));
    canvas.addEventListener('pointermove', (e) => this._onCursorMove(e));
    canvas.addEventListener('pointerup', (e) => this._onCursorUp(e));
  }

  startWarmup() {
    this.warmup = 0;
    this.warmupActive = true;
  }

  setTriggerLevelIndicator(show, normY) {
    this.showTrigLevel = show;
    this.trigLevelNorm = normY;
    this._trigLevelUntil = performance.now() + 2200;
  }

  clearPhosphor() {
    this.pctx.globalCompositeOperation = 'source-over';
    this.pctx.fillStyle = '#000';
    this.pctx.fillRect(0, 0, this.phosphor.width, this.phosphor.height);
  }

  _normFromEvent(e) {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * 2 - 1,
      y: 1 - ((e.clientY - r.top) / r.height) * 2,
    };
  }

  _onCursorDown(e) {
    if (!state.cursors.enabled || state.cursors.mode === 'OFF') return;
    const p = this._normFromEvent(e);
    const c = state.cursors;
    const thresh = 0.08;
    if (c.mode === 'V' || c.mode === 'VT') {
      if (Math.abs(p.y - c.v1) < thresh) this._dragCursor = 'v1';
      else if (Math.abs(p.y - c.v2) < thresh) this._dragCursor = 'v2';
    }
    if (!this._dragCursor && (c.mode === 'T' || c.mode === 'VT')) {
      if (Math.abs(p.x - c.t1) < thresh) this._dragCursor = 't1';
      else if (Math.abs(p.x - c.t2) < thresh) this._dragCursor = 't2';
    }
    if (this._dragCursor) {
      this.canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    }
  }

  _onCursorMove(e) {
    if (!this._dragCursor) return;
    const p = this._normFromEvent(e);
    const c = state.cursors;
    const v = Math.min(Math.max(p.y, -1), 1);
    const t = Math.min(Math.max(p.x, -1), 1);
    if (this._dragCursor === 'v1') c.v1 = v;
    if (this._dragCursor === 'v2') c.v2 = v;
    if (this._dragCursor === 't1') c.t1 = t;
    if (this._dragCursor === 't2') c.t2 = t;
  }

  _onCursorUp(e) {
    if (this._dragCursor) {
      try { this.canvas.releasePointerCapture(e.pointerId); } catch (_) {}
      this._dragCursor = null;
    }
  }

  render(ch1, ch2, xyMode) {
    const now = performance.now();
    const dt = Math.min((now - this._lastFrame) / 1000, 0.05);
    this._lastFrame = now;

    const W = this.canvas.width;
    const H = this.canvas.height;
    const pctx = this.pctx;

    if (this.warmupActive) {
      this.warmup = Math.min(1, this.warmup + dt * 1.1);
      if (this.warmup >= 1) this.warmupActive = false;
    }

    // Persistence knob: 0 = short (fast fade), 1 = long afterglow
    const persist = Math.min(Math.max(state.persistence, 0), 1);
    const halfLife = 0.04 + persist * 0.35;
    const fadeAlpha = 1 - Math.pow(0.5, dt / halfLife);

    pctx.globalCompositeOperation = 'source-over';
    pctx.fillStyle = `rgba(0, 8, 4, ${Math.min(fadeAlpha, 0.5)})`;
    pctx.fillRect(0, 0, W, H);

    pctx.globalCompositeOperation = 'lighter';

    const intensity = state.power ? state.intensity : 0;
    const focus = state.focus;
    const astig = 1 - state.astigmatism; // higher astig = thicker/softer
    const lineWidth = 1.0 + (1 - focus) * 5 + astig * 3;
    const glowAlpha = 0.25 + intensity * 0.75;

    if (state.power && intensity > 0.01 && !state.freeze) {
      const warmScale = this.warmupActive ? (0.15 + this.warmup * 0.85) : 1;
      const beamScale = state.beamFinder ? 0.12 : 1;

      pctx.save();
      pctx.translate(W / 2, H / 2);
      pctx.rotate((state.scanRotation * Math.PI) / 180);
      pctx.translate(-W / 2, -H / 2);

      if (xyMode && ch1 && ch2) {
        this._drawXY(pctx, ch1, ch2, lineWidth, glowAlpha, warmScale * beamScale, W, H);
      } else {
        this._drawYT(pctx, ch1, ch2, lineWidth, glowAlpha, warmScale * beamScale, W, H);
      }
      pctx.restore();
    }

    pctx.globalCompositeOperation = 'source-over';

    const ctx = this.ctx;
    ctx.fillStyle = state.power ? '#020804' : '#010402';
    ctx.fillRect(0, 0, W, H);

    if (state.power) {
      this.bctx.clearRect(0, 0, this.bloom.width, this.bloom.height);
      this.bctx.filter = 'blur(2px)';
      this.bctx.drawImage(this.phosphor, 0, 0, this.bloom.width, this.bloom.height);
      this.bctx.filter = 'none';

      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.35 + intensity * 0.4;
      ctx.drawImage(this.bloom, 0, 0, W, H);
      ctx.globalAlpha = 1;
      ctx.drawImage(this.phosphor, 0, 0);
      if (intensity > 0.4) {
        ctx.globalAlpha = (intensity - 0.4) * 0.55;
        ctx.drawImage(this.bloom, 0, 0, W, H);
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }

    this._drawGraticule(ctx, W, H);

    if (state.cursors.enabled && state.cursors.mode !== 'OFF' && state.power) {
      this._drawCursors(ctx, W, H);
    }

    if (this.showTrigLevel && now < (this._trigLevelUntil || 0) && state.power && !xyMode) {
      this._drawTrigLevel(ctx, W, H);
    }

    if (!state.power) {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(0, 0, W, H);
    }
  }

  _drawGraticule(ctx, W, H) {
    const illum = state.scaleIllum;
    const powered = state.power;
    const a = powered ? 0.15 + illum * 0.55 : 0.04;

    const cols = 10;
    const rows = 8;
    const stepX = W / cols;
    const stepY = H / rows;

    ctx.save();

    ctx.strokeStyle = `rgba(180, 220, 200, ${a * 0.28})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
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

    ctx.strokeStyle = `rgba(180, 230, 200, ${a * 0.7})`;
    ctx.lineWidth = 2;
    ctx.strokeRect(0.5, 0.5, W - 1, H - 1);

    ctx.strokeStyle = `rgba(200, 255, 220, ${a * 0.75})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, H);
    ctx.moveTo(0, cy);
    ctx.lineTo(W, cy);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 10, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  _drawCursors(ctx, W, H) {
    const c = state.cursors;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.font = '13px "IBM Plex Mono", monospace';

    const drawH = (yNorm, label, color) => {
      const y = H / 2 - yNorm * (H / 2);
      ctx.strokeStyle = color;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.fillRect(6, y - 9, 36, 16);
      ctx.fillStyle = '#000';
      ctx.fillText(label, 10, y + 3);
    };

    const drawV = (xNorm, label, color) => {
      const x = W / 2 + xNorm * (W / 2);
      ctx.strokeStyle = color;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.fillRect(x - 20, 6, 40, 16);
      ctx.fillStyle = '#000';
      ctx.fillText(label, x - 16, 18);
    };

    const cyan = 'rgba(100, 220, 255, 0.85)';
    const magenta = 'rgba(255, 120, 220, 0.85)';

    if (c.mode === 'V' || c.mode === 'VT') {
      drawH(c.v1, 'V1', cyan);
      drawH(c.v2, 'V2', magenta);
    }
    if (c.mode === 'T' || c.mode === 'VT') {
      drawV(c.t1, 'T1', cyan);
      drawV(c.t2, 'T2', magenta);
    }
    ctx.restore();
  }

  _drawTrigLevel(ctx, W, H) {
    const src = state.trigger.source === 'CH2' ? state.ch2 : state.ch1;
    const divScale = 4 * src.voltsPerDiv * src.probe / Math.max(src.vernier, 0.05);
    const yNorm = state.trigger.level / divScale + src.position * 0.5;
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
      const hOff = state.hPosition * 0.5;
      return ((i / (n - 1)) + hOff) * W;
    };

    const draw = (data, color) => {
      if (!data || data.length < 2) return;
      const n = data.length;
      pctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = mapX(i, n);
        const y = mapY(data[i]);
        if (i === 0) pctx.moveTo(x, y);
        else pctx.lineTo(x, y);
      }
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

    if (mode === 'CH1' || mode === 'DUAL' || mode === 'CHOP') {
      if (ch1) draw(ch1, C1);
    }
    if (mode === 'CH2' || mode === 'DUAL' || mode === 'CHOP') {
      if (ch2) draw(ch2, C2);
    }
    if (mode === 'INVERT') {
      if (ch2) {
        const inv = new Float32Array(ch2.length);
        for (let i = 0; i < ch2.length; i++) inv[i] = -ch2[i];
        draw(inv, C2);
      }
    }
    if (mode === 'ADD' && ch1 && ch2) {
      const n = Math.min(ch1.length, ch2.length);
      const add = new Float32Array(n);
      for (let i = 0; i < n; i++) add[i] = ch1[i] + ch2[i];
      draw(add, CADD);
    }
    if (mode === 'SUB' && ch1 && ch2) {
      const n = Math.min(ch1.length, ch2.length);
      const sub = new Float32Array(n);
      for (let i = 0; i < n; i++) sub[i] = ch1[i] - ch2[i];
      draw(sub, CADD);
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
