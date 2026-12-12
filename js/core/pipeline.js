/**
 * Display pipeline — trigger, process channels, measure, feed CRT renderer.
 */

import {
  state, notify,
  effectiveVoltsDiv, effectiveTimeDiv,
} from './state.js';
import { audioEngine } from '../audio/engine.js';
import {
  findTrigger, processChannel, bandwidthLimit, removeDC,
  measureWaveform,
} from '../audio/trigger.js';

export class DisplayPipeline {
  constructor(renderer) {
    this.renderer = renderer;
    this.fpsAccum = 0;
    this.fpsFrames = 0;
    this.fps = 60;
    this._holdoffUntil = 0;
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
    if (!state.power) {
      this.renderer.render(null, null, false);
      return;
    }

    // Freeze holds the last drawn sweep
    if (state.freeze && state.display.valid) {
      this.renderer.render(state.display.ch1, state.display.ch2, state.xyMode);
      return;
    }

    const sr = state.sampleRate;
    const timeMs = effectiveTimeDiv();
    const windowMs = timeMs * 10;
    state.display.timeWindowMs = windowMs;

    const need = Math.min(
      audioEngine.historySize || sr,
      Math.max(256, Math.ceil((windowMs / 1000) * sr / Math.max(state.hMag, 1)))
    );

    let raw1, raw2;
    if (audioEngine.ready) {
      raw1 = audioEngine.getHistory(1, Math.min(need + 256, audioEngine.historySize || need));
      raw2 = audioEngine.getHistory(2, Math.min(need + 256, audioEngine.historySize || need));
    } else {
      raw1 = new Float32Array(512);
      raw2 = new Float32Array(512);
    }

    // Bandwidth limit (20 MHz sim → ~15 kHz for audio-ish; use 8 kHz gentle LPF)
    if (state.ch1.bwLimit) bandwidthLimit(raw1, sr, 8000);
    if (state.ch2.bwLimit) bandwidthLimit(raw2, sr, 8000);

    // Trigger source (pre-position, raw volts ≈ sample amplitude)
    const srcRaw = state.trigger.source === 'CH2' ? raw2 : raw1;
    const srcCh = state.trigger.source === 'CH2' ? state.ch2 : state.ch1;

    // Trigger coupling
    let trigBuf = srcRaw;
    if (state.trigger.coupling === 'AC') trigBuf = removeDC(srcRaw);

    const prewave = Math.floor(trigBuf.length * 0.2);
    const holdoffSamples = Math.floor(state.trigger.holdoff * trigBuf.length);

    const now = performance.now();
    let trig = { index: 0, found: false, data: trigBuf };

    if (now >= this._holdoffUntil) {
      trig = findTrigger(trigBuf, {
        level: state.trigger.level,
        slope: state.trigger.slope,
        prewave,
        length: trigBuf.length,
        holdoff: holdoffSamples,
        noiseReject: state.trigger.noiseReject,
      });
      if (trig.found && holdoffSamples > 0) {
        // Soft holdoff window after a trigger (ms)
        this._holdoffUntil = now + (holdoffSamples / sr) * 1000;
      }
    }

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

    // Vertical processing: probe attenuation + vernier
    const gain1 = state.ch1.probe * state.ch1.vernier;
    const gain2 = state.ch2.probe * state.ch2.vernier;
    const d1 = processChannel(raw1T, state.ch1.coupling, state.ch1.voltsPerDiv, state.ch1.position, gain1);
    const d2 = processChannel(raw2T, state.ch2.coupling, state.ch2.voltsPerDiv, state.ch2.position, gain2);

    const mode = state.trigger.mode;
    let showNew = true;

    if (state.trigger.forceTrigger) {
      showNew = true;
      state.trigger.forceTrigger = false;
      state.trigger.triggered = true;
    } else if (mode === 'NORM') {
      if (!trig.found) showNew = false;
    } else if (mode === 'SINGLE') {
      if (!state.trigger.singleArmed) {
        showNew = false;
      } else if (trig.found) {
        state.trigger.singleArmed = false;
      } else {
        showNew = false;
      }
    }

    if (trig.found) {
      state.trigger.triggered = true;
    } else if (mode === 'AUTO') {
      state.trigger.triggered = true;
    } else {
      state.trigger.triggered = false;
    }

    const N = 720;
    const dsample = (src, n) => {
      if (src.length === n) return src;
      const out = new Float32Array(n);
      if (src.length === 0) return out;
      for (let i = 0; i < n; i++) {
        const s = (i / (n - 1)) * (src.length - 1);
        const i0 = Math.floor(s);
        const i1 = Math.min(i0 + 1, src.length - 1);
        const f = s - i0;
        out[i] = src[i0] * (1 - f) + src[i1] * f;
      }
      return out;
    };

    if (showNew || !state.display.valid) {
      state.display.ch1 = dsample(d1, N);
      state.display.ch2 = dsample(d2, N);
      state.display.raw1 = dsample(raw1T, N);
      state.display.raw2 = dsample(raw2T, N);
      state.display.n = N;
      state.display.valid = true;
    }

    this._updateMeasurements();

    this.renderer.render(state.display.ch1, state.display.ch2, state.xyMode);
    notify('display-tick');
  }

  _updateMeasurements() {
    const ch = state.measure.ch === 'CH2' ? state.display.ch2 : state.display.ch1;
    const chCfg = state.measure.ch === 'CH2' ? state.ch2 : state.ch1;
    const evd = effectiveVoltsDiv(chCfg);
    const m = measureWaveform(ch, state.display.timeWindowMs);

    // Convert normalized screen units back to volts:
    // screen y = V / (4*evd) → V = y * 4 * evd
    const toVolts = 4 * evd;
    state.measure.vpp = m.vpp * toVolts;
    state.measure.vrms = m.vrms * toVolts;
    state.measure.vmax = m.vmax * toVolts;
    state.measure.vmin = m.vmin * toVolts;
    state.measure.freq = m.freq;
    state.measure.period = m.period;
  }

  flashTriggerLevel() {
    const src = state.trigger.source === 'CH2' ? state.ch2 : state.ch1;
    const divScale = 4 * src.voltsPerDiv * src.probe / Math.max(src.vernier, 0.05);
    const yNorm = state.trigger.level / divScale + src.position * 0.5;
    this.renderer.setTriggerLevelIndicator(true, yNorm);
  }
}
