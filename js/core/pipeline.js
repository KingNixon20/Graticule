/**
 * Display pipeline — trigger, process channels, feed CRT renderer.
 */

import { state, VOLTS_PER_DIV, TIME_PER_DIV_MS, subscribe, notify } from './state.js';
import { audioEngine } from '../audio/engine.js';
import { findTrigger, processChannel, sliceTimeWindow } from '../audio/trigger.js';

export class DisplayPipeline {
  constructor(renderer) {
    this.renderer = renderer;
    this.trigLevelHideTimer = 0;
    this.fpsAccum = 0;
    this.fpsFrames = 0;
    this.fps = 60;

    this._raw1 = new Float32Array(4096);
    this._raw2 = new Float32Array(4096);
    this._proc1 = new Float32Array(4096);
    this._proc2 = new Float32Array(4096);
    this._disp1 = new Float32Array(4096);
    this._disp2 = new Float32Array(4096);

    this.frozen = false;
  }

  start() {
    const loop = () => {
      const t0 = performance.now();
      this.tick();
      const dt = performance.now() - t0;
      this.fpsAccum += dt;
      this.fpsFrames++;
      if (this.fpsFrames >= 30) {
        const avg = this.fpsAccum / this.fpsFrames;
        this.fps = Math.round(1000 / Math.max(avg, 0.1));
        this.fpsAccum = 0;
        this.fpsFrames = 0;
        const el = document.getElementById('fps-counter');
        if (el) el.textContent = String(this.fps);
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  tick() {
    // Always render CRT (graticule, decay, warm-up) even when powered off
    if (!state.power) {
      this.renderer.render(null, null, false);
      return;
    }

    // Gather raw samples
    let raw1, raw2;

    if (audioEngine.ready) {
      // Prefer history for longer windows; analyser for tight windows
      const sr = state.sampleRate;
      const windowMs = state.timePerDiv * 10;
      const need = Math.min(
        audioEngine.historySize,
        Math.max(256, Math.ceil((windowMs / 1000) * sr))
      );

      // Pull from history (always available)
      raw1 = audioEngine.getHistory(1, need);
      raw2 = audioEngine.getHistory(2, need);
    } else {
      // No audio yet — show a faint center line
      raw1 = new Float32Array(512);
      raw2 = new Float32Array(512);
    }

    // Coupling
    const proc1 = processChannel(raw1, state.ch1.coupling, state.ch1.voltsPerDiv, state.ch1.position);
    const proc2 = processChannel(raw2, state.ch2.coupling, state.ch2.voltsPerDiv, state.ch2.position);

    // Trigger on the selected source BEFORE vertical position offset for stability
    // Use raw (pre-position) for trigger level in volts
    const srcRaw = state.trigger.source === 'CH2' ? raw2 : raw1;
    const srcCh = state.trigger.source === 'CH2' ? state.ch2 : state.ch1;
    const srcCoupling = srcCh.coupling;

    // Trigger level in the same domain as raw samples (volts if we treat sample as volts ~1=1V)
    // Our samples are typically -1..1 (analyser). Treat as volts for level comparison.
    const prewave = Math.floor(srcRaw.length * 0.25);
    const trig = findTrigger(srcRaw, {
      level: state.trigger.level,
      slope: state.trigger.slope,
      prewave,
      length: srcRaw.length,
    });

    // Apply same reorder to both channels
    const reorder = (buf, trigIndex, prewave, length) => {
      const out = new Float32Array(length);
      const srcStart = trigIndex - prewave;
      for (let k = 0; k < length; k++) {
        const idx = srcStart + k;
        out[k] = idx >= 0 && idx < buf.length ? buf[idx] : 0;
      }
      return out;
    };

    let raw1T, raw2T;
    if (trig.found) {
      raw1T = reorder(raw1, trig.index, prewave, raw1.length);
      raw2T = reorder(raw2, trig.index, prewave, raw2.length);
    } else {
      raw1T = raw1;
      raw2T = raw2;
    }

    // Recompute coupling after trigger align
    const d1 = processChannel(raw1T, state.ch1.coupling, state.ch1.voltsPerDiv, state.ch1.position);
    const d2 = processChannel(raw2T, state.ch2.coupling, state.ch2.voltsPerDiv, state.ch2.position);

    // Trigger mode logic
    const mode = state.trigger.mode;
    let showNew = true;

    if (mode === 'NORM') {
      if (!trig.found) showNew = false;
    } else if (mode === 'SINGLE') {
      if (!state.trigger.singleArmed) {
        showNew = false;
      } else if (trig.found) {
        state.trigger.singleArmed = false;
        // keep the captured sweep
      } else {
        showNew = false;
      }
    }
    // AUTO always shows (free-runs)

    if (trig.found) {
      state.trigger.triggered = true;
    } else if (mode === 'AUTO') {
      state.trigger.triggered = true; // AUTO always "triggered" visually
    } else {
      state.trigger.triggered = false;
    }

    if (showNew || !state.display.valid) {
      // Resample to a stable display length (e.g. 720 points)
      const N = 720;
      const dsample = (src, n) => {
        if (src.length === n) return src;
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const s = (i / (n - 1)) * (src.length - 1);
          const i0 = Math.floor(s);
          const i1 = Math.min(i0 + 1, src.length - 1);
          const f = s - i0;
          out[i] = src[i0] * (1 - f) + src[i1] * f;
        }
        return out;
      };

      state.display.ch1 = dsample(d1, N);
      state.display.ch2 = dsample(d2, N);
      state.display.n = N;
      state.display.valid = true;
    }

    // INVERT CH2 is a display mode — CRT handles it. ADD too.
    this.renderer.render(state.display.ch1, state.display.ch2, state.xyMode);
    notify('display-tick');
  }

  /** Called when trigger level knob moves */
  flashTriggerLevel() {
    const src = state.trigger.source === 'CH2' ? state.ch2 : state.ch1;
    const divScale = 4 * src.voltsPerDiv;
    const yNorm = state.trigger.level / divScale + src.position * 0.5;
    this.renderer.setTriggerLevelIndicator(true, yNorm);
  }
}
