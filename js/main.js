/**
 * Graticule — Analog CRT Oscilloscope
 * Bootstrap, control wiring, audio deck, render loop glue.
 */

import {
  state, notify, subscribe,
  VOLTS_PER_DIV, TIME_PER_DIV_MS,
  fmtVoltsPerDiv, fmtTimePerDiv, fmtFreq, fmtTime,
} from './core/state.js';
import { audioEngine } from './audio/engine.js';
import { CRTRenderer } from './render/crt.js';
import { DisplayPipeline } from './core/pipeline.js';
import { Knob, SelectorSwitch, ToggleSwitch } from './ui/knobs.js';

// ---------- CRT + Pipeline ----------
const canvas = document.getElementById('crt-canvas');
const renderer = new CRTRenderer(canvas);
const pipeline = new DisplayPipeline(renderer);

// ---------- Readouts ----------
function updateReadouts() {
  const ch1v = document.getElementById('readout-ch1');
  const ch2v = document.getElementById('readout-ch2');
  const timev = document.getElementById('readout-time');
  const trigv = document.getElementById('readout-trig');
  const modev = document.getElementById('readout-mode');

  if (ch1v) ch1v.textContent = `CH1  ${fmtVoltsPerDiv(state.ch1.voltsPerDiv)}/div`;
  if (ch2v) ch2v.textContent = `CH2  ${fmtVoltsPerDiv(state.ch2.voltsPerDiv)}/div`;
  if (timev) {
    timev.textContent = state.xyMode
      ? 'X-Y  Lissajous'
      : `TIME  ${fmtTimePerDiv(state.timePerDiv)}/div`;
  }
  if (trigv) {
    const t = state.trigger;
    trigv.textContent = `TRIG  ${t.mode} ${t.slope === 'rising' ? '+' : '−'} ${t.source}`;
  }
  if (modev) {
    modev.textContent = state.xyMode ? 'X-Y' : state.verticalMode;
  }

  const valCh1 = document.getElementById('val-ch1-volts');
  const valCh2 = document.getElementById('val-ch2-volts');
  const valTime = document.getElementById('val-time');
  const valTrig = document.getElementById('val-trig-level');
  const valFreq = document.getElementById('val-func-freq');
  const valAmp = document.getElementById('val-func-amp');
  const valPhase = document.getElementById('val-func-phase');

  if (valCh1) valCh1.textContent = fmtVoltsPerDiv(state.ch1.voltsPerDiv);
  if (valCh2) valCh2.textContent = fmtVoltsPerDiv(state.ch2.voltsPerDiv);
  if (valTime) valTime.textContent = fmtTimePerDiv(state.timePerDiv);
  if (valTrig) valTrig.textContent = `${state.trigger.level.toFixed(2)} V`;
  if (valFreq) valFreq.textContent = fmtFreq(state.funcGen.frequency);
  if (valAmp) valAmp.textContent = state.funcGen.amplitude.toFixed(2);
  if (valPhase) valPhase.textContent = `${Math.round(state.funcGen.phase)}°`;

  const trigLed = document.getElementById('trig-led');
  const trigText = document.getElementById('trig-text');
  if (trigLed && trigText) {
    const on = state.trigger.triggered && state.power;
    trigLed.classList.toggle('on', on);
    trigText.classList.toggle('on', on);
  }
}

subscribe(() => updateReadouts());

// ---------- Power ----------
const powerSwitch = new ToggleSwitch(document.getElementById('power-switch'), (on) => {
  state.power = on;
  const led = document.getElementById('power-led');
  if (led) led.classList.toggle('on', on);
  if (on) {
    renderer.startWarmup();
    ensureAudio();
    // Re-apply function generator state so audio matches the panel
    audioEngine.setFuncEnabled(state.funcGen.enabled);
    audioEngine.setFuncFrequency(state.funcGen.frequency);
    audioEngine.setFuncAmplitude(state.funcGen.amplitude);
    audioEngine.setFuncPhase(state.funcGen.phase);
    audioEngine.setFuncWaveform(state.funcGen.waveform);
  }
  notify('power', on);
});

// ---------- CRT knobs ----------
new Knob(document.getElementById('knob-intensity'), {
  min: 0, max: 1, value: state.intensity, default: 0.72,
  onChange: (v) => { state.intensity = v; },
});
new Knob(document.getElementById('knob-focus'), {
  min: 0, max: 1, value: state.focus, default: 0.55,
  onChange: (v) => { state.focus = v; },
});
new Knob(document.getElementById('knob-scale'), {
  min: 0, max: 1, value: state.scaleIllum, default: 0.45,
  onChange: (v) => { state.scaleIllum = v; },
});

// ---------- CH1 / CH2 ----------
new Knob(document.getElementById('knob-ch1-volts'), {
  steps: VOLTS_PER_DIV,
  value: state.ch1.voltsPerDiv,
  onChange: (v) => { state.ch1.voltsPerDiv = v; updateReadouts(); },
});
new Knob(document.getElementById('knob-ch2-volts'), {
  steps: VOLTS_PER_DIV,
  value: state.ch2.voltsPerDiv,
  onChange: (v) => { state.ch2.voltsPerDiv = v; updateReadouts(); },
});
new Knob(document.getElementById('knob-ch1-pos'), {
  min: -1, max: 1, value: 0, default: 0,
  onChange: (v) => { state.ch1.position = v; },
});
new Knob(document.getElementById('knob-ch2-pos'), {
  min: -1, max: 1, value: 0, default: 0,
  onChange: (v) => { state.ch2.position = v; },
});

new SelectorSwitch(document.getElementById('sw-ch1-coupling'), (v) => {
  state.ch1.coupling = v;
  notify('coupling');
});
new SelectorSwitch(document.getElementById('sw-ch2-coupling'), (v) => {
  state.ch2.coupling = v;
  notify('coupling');
});

new SelectorSwitch(document.getElementById('sw-vertical-mode'), (v) => {
  state.verticalMode = v;
  updateReadouts();
});

new SelectorSwitch(document.getElementById('sw-ch1-src'), (v) => {
  state.ch1.source = v;
  ensureAudio();
  audioEngine.setChannelSource(1, v);
});
new SelectorSwitch(document.getElementById('sw-ch2-src'), (v) => {
  state.ch2.source = v;
  ensureAudio();
  audioEngine.setChannelSource(2, v);
});

// ---------- Horizontal ----------
new Knob(document.getElementById('knob-time'), {
  steps: TIME_PER_DIV_MS,
  value: state.timePerDiv,
  onChange: (v) => { state.timePerDiv = v; updateReadouts(); },
});
new Knob(document.getElementById('knob-hpos'), {
  min: -1, max: 1, value: 0, default: 0,
  onChange: (v) => { state.hPosition = v; },
});

new ToggleSwitch(document.getElementById('xy-switch'), (on) => {
  state.xyMode = on;
  const led = document.getElementById('xy-led');
  if (led) led.classList.toggle('on', on);
  updateReadouts();
});

// ---------- Trigger ----------
const trigLevelKnob = new Knob(document.getElementById('knob-trig-level'), {
  min: -1, max: 1, value: 0, default: 0,
  onChange: (v) => {
    state.trigger.level = v;
    pipeline.flashTriggerLevel();
    updateReadouts();
  },
});

new SelectorSwitch(document.getElementById('sw-slope'), (v) => {
  state.trigger.slope = v;
  updateReadouts();
});
new SelectorSwitch(document.getElementById('sw-trig-src'), (v) => {
  state.trigger.source = v;
  updateReadouts();
});
new SelectorSwitch(document.getElementById('sw-trig-mode'), (v) => {
  state.trigger.mode = v;
  if (v === 'SINGLE') {
    state.trigger.singleArmed = true;
  }
  updateReadouts();
});

document.getElementById('btn-single-rearm')?.addEventListener('click', () => {
  state.trigger.singleArmed = true;
  state.trigger.mode = 'SINGLE';
  const sw = document.getElementById('sw-trig-mode');
  if (sw) {
    sw.dataset.value = 'SINGLE';
    sw.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.val === 'SINGLE');
    });
  }
  updateReadouts();
});

// ---------- CAL ----------
let calOn = false;
document.getElementById('btn-cal')?.addEventListener('click', () => {
  ensureAudio();
  calOn = !calOn;
  audioEngine.setCal(calOn);
});

// ---------- Function generator ----------
function ensureAudio() {
  // Fire-and-forget; never block control updates on AudioContext resume
  audioEngine.resume().catch(() => {});
}

new SelectorSwitch(document.getElementById('sw-func-wave'), (v) => {
  ensureAudio();
  audioEngine.setFuncWaveform(v);
});

new Knob(document.getElementById('knob-func-freq'), {
  min: 20, max: 20000, value: 1000, default: 1000, log: true,
  onChange: (v) => {
    ensureAudio();
    audioEngine.setFuncFrequency(v);
    updateReadouts();
  },
});

new Knob(document.getElementById('knob-func-amp'), {
  min: 0, max: 1, value: 0.8, default: 0.8,
  onChange: (v) => {
    ensureAudio();
    audioEngine.setFuncAmplitude(v);
    updateReadouts();
  },
});

new Knob(document.getElementById('knob-func-phase'), {
  min: 0, max: 360, value: 0, default: 0,
  onChange: (v) => {
    ensureAudio();
    audioEngine.setFuncPhase(v);
    updateReadouts();
  },
});

new ToggleSwitch(document.getElementById('func-enable'), (on) => {
  ensureAudio();
  audioEngine.setFuncEnabled(on);
  const led = document.getElementById('func-led');
  if (led) led.classList.toggle('on', on);
});

// ---------- Audio deck ----------
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const trackTitle = document.getElementById('track-title');
const timeDisplay = document.getElementById('time-display');
const seekBar = document.getElementById('seek-bar');

document.getElementById('btn-browse')?.addEventListener('click', () => fileInput?.click());

fileInput?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (file) await loadAudioFile(file);
});

['dragenter', 'dragover'].forEach((ev) => {
  dropZone?.addEventListener(ev, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.add('dragover');
  });
});
['dragleave', 'drop'].forEach((ev) => {
  dropZone?.addEventListener(ev, (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.remove('dragover');
  });
});
dropZone?.addEventListener('drop', async (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) await loadAudioFile(file);
});

async function loadAudioFile(file) {
  try {
    await audioEngine.loadFile(file);
    if (trackTitle) trackTitle.textContent = file.name;
    if (seekBar) seekBar.value = '0';
    updateTransportUI();
  } catch (err) {
    console.error('Failed to load audio', err);
    if (trackTitle) trackTitle.textContent = `Error: ${err.message}`;
  }
}

document.getElementById('btn-play')?.addEventListener('click', () => {
  ensureAudio();
  if (audioEngine.fileBuffer) {
    audioEngine.play();
  } else {
    audioEngine.setFuncEnabled(true);
    const led = document.getElementById('func-led');
    if (led) led.classList.add('on');
  }
});

document.getElementById('btn-pause')?.addEventListener('click', () => {
  audioEngine.pause();
});

document.getElementById('btn-stop')?.addEventListener('click', () => {
  audioEngine.stop();
  if (seekBar) seekBar.value = '0';
  updateTransportUI();
});

seekBar?.addEventListener('input', (e) => {
  const dur = state.audio.duration || 0;
  const t = (Number(e.target.value) / 1000) * dur;
  audioEngine.seek(t);
});

new ToggleSwitch(document.getElementById('btn-mute'), (on) => {
  ensureAudio();
  audioEngine.setMuted(on);
  const led = document.getElementById('mute-led');
  if (led) led.classList.toggle('on', on);
});

new Knob(document.getElementById('knob-monitor'), {
  min: 0, max: 1, value: 0.5, default: 0.5,
  onChange: (v) => {
    ensureAudio();
    audioEngine.setMonitorVolume(v);
  },
});

function updateTransportUI() {
  const cur = state.audio.currentTime || 0;
  const dur = state.audio.duration || 0;
  if (timeDisplay) {
    timeDisplay.textContent = `${fmtTime(cur)} / ${fmtTime(dur)}`;
  }
  if (seekBar && document.activeElement !== seekBar) {
    const n = dur > 0 ? (cur / dur) * 1000 : 0;
    seekBar.value = String(Math.min(Math.max(n, 0), 1000));
  }
  if (trackTitle && state.audio.fileName) {
    const status = state.audio.playing ? '▶' : (cur >= dur && dur > 0 ? '■' : '❚❚');
    trackTitle.textContent = `${status}  ${state.audio.fileName}`;
  }
}

// Poll transport
setInterval(updateTransportUI, 200);

// ---------- Init ----------
async function boot() {
  updateReadouts();
  pipeline.start();

  // Start audio on first user gesture (browser policy)
  const startAudio = async () => {
    try {
      await audioEngine.resume();
      // Default func gen on
      audioEngine.setFuncEnabled(true);
    } catch (e) {
      console.warn(e);
    }
    window.removeEventListener('pointerdown', startAudio);
    window.removeEventListener('keydown', startAudio);
  };
  window.addEventListener('pointerdown', startAudio);
  window.addEventListener('keydown', startAudio);

  // Also try immediately (may already be allowed)
  try {
    await audioEngine.init();
  } catch (_) { /* wait for gesture */ }
}

boot();

// Expose for debugging
window.Graticule = { state, audioEngine, pipeline, renderer };
