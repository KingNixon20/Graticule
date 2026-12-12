/**
 * Graticule — Analog CRT Oscilloscope
 * Bootstrap, control wiring, audio deck, render loop glue.
 */

import {
  state, notify, subscribe,
  VOLTS_PER_DIV, TIME_PER_DIV_MS, MAG_FACTORS,
  fmtVoltsPerDiv, fmtTimePerDiv, fmtFreq, fmtTime, fmtVolt,
  effectiveVoltsDiv, effectiveTimeDiv,
} from './core/state.js';
import { audioEngine } from './audio/engine.js';
import { CRTRenderer } from './render/crt.js';
import { DisplayPipeline } from './core/pipeline.js';
import { Knob, SelectorSwitch, ToggleSwitch } from './ui/knobs.js';

const canvas = document.getElementById('crt-canvas');
const renderer = new CRTRenderer(canvas);
const pipeline = new DisplayPipeline(renderer);

function ensureAudio() {
  audioEngine.resume().catch(() => {});
}

let calOn = false;

// ---------- Readouts ----------
function updateReadouts() {
  const set = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };

  set('readout-ch1', `CH1  ${fmtVoltsPerDiv(effectiveVoltsDiv(state.ch1))}/div`);
  set('readout-ch2', `CH2  ${fmtVoltsPerDiv(effectiveVoltsDiv(state.ch2))}/div`);

  if (state.xyMode) {
    set('readout-time', 'X-Y  Lissajous');
  } else {
    const t = effectiveTimeDiv();
    const mag = state.hMag > 1 ? `  ×${state.hMag}` : '';
    set('readout-time', `TIME  ${fmtTimePerDiv(t)}/div${mag}`);
  }

  const t = state.trigger;
  set('readout-trig', `TRIG  ${t.mode} ${t.slope === 'rising' ? '+' : '−'} ${t.source}${t.noiseReject ? ' NR' : ''}`);
  set('readout-mode', state.xyMode ? 'X-Y' : state.verticalMode);

  set('val-ch1-volts', fmtVoltsPerDiv(state.ch1.voltsPerDiv));
  set('val-ch2-volts', fmtVoltsPerDiv(state.ch2.voltsPerDiv));
  set('val-time', fmtTimePerDiv(state.timePerDiv));
  set('val-trig-level', `${state.trigger.level.toFixed(2)} V`);
  set('val-func-freq', fmtFreq(state.funcGen.frequency));
  set('val-func-amp', state.funcGen.amplitude.toFixed(2));
  set('val-func-phase', `${Math.round(state.funcGen.phase)}°`);
  set('val-func-dc', state.funcGen.dcOffset.toFixed(2));
  set('val-func-duty', `${Math.round(state.funcGen.duty * 100)}%`);
  set('val-scanrot', `${state.scanRotation.toFixed(1)}°`);
  set('val-holdoff', `${Math.round(state.trigger.holdoff * 100)}%`);
  set('val-hmag', `×${state.hMag}`);
  set('val-rate', `${state.audio.playbackRate.toFixed(2)}×`);

  const varTxt = (v) => (Math.abs(v - 1) < 0.01 ? 'CAL' : `${v.toFixed(2)}×`);
  set('val-ch1-var', varTxt(state.ch1.vernier));
  set('val-ch2-var', varTxt(state.ch2.vernier));
  set('val-time-var', Math.abs(state.timeVernier - 1) < 0.01 ? 'CAL' : `${state.timeVernier.toFixed(2)}×`);

  const trigLed = document.getElementById('trig-led');
  const trigText = document.getElementById('trig-text');
  if (trigLed && trigText) {
    const on = state.trigger.triggered && state.power;
    trigLed.classList.toggle('on', on);
    trigText.classList.toggle('on', on);
  }

  // Measurements
  const m = state.measure;
  set('m-vpp', fmtVolt(m.vpp));
  set('m-vrms', fmtVolt(m.vrms));
  set('m-vmax', fmtVolt(m.vmax));
  set('m-vmin', fmtVolt(m.vmin));
  set('m-freq', fmtFreq(m.freq));
  set('m-period', m.period > 0 ? `${(m.period * 1000).toFixed(3)} ms` : '—');

  const c = state.cursors;
  if (c.mode === 'OFF') {
    set('m-dv', '—');
    set('m-dt', '—');
    set('m-dtf', '—');
  } else {
    const chCfg = state.measure.ch === 'CH2' ? state.ch2 : state.ch1;
    const evd = effectiveVoltsDiv(chCfg);
    const dv = Math.abs(c.v1 - c.v2) * 4 * evd;
    const dtNorm = Math.abs(c.t2 - c.t1);
    const dt = dtNorm * (state.display.timeWindowMs / 1000);
    set('m-dv', c.mode.includes('V') ? fmtVolt(dv) : '—');
    set('m-dt', c.mode.includes('T') ? `${(dt * 1000).toFixed(3)} ms` : '—');
    set('m-dtf', c.mode.includes('T') && dt > 0 ? fmtFreq(1 / dt) : '—');
  }
}

subscribe(() => updateReadouts());
setInterval(updateReadouts, 120);

// ---------- Power ----------
new ToggleSwitch(document.getElementById('power-switch'), (on) => {
  state.power = on;
  const led = document.getElementById('power-led');
  if (led) led.classList.toggle('on', on);

  if (on) {
    renderer.startWarmup();
    ensureAudio();
    audioEngine.setPowered(true);
    audioEngine.setFuncEnabled(state.funcGen.enabled);
    audioEngine.setFuncFrequency(state.funcGen.frequency);
    audioEngine.setFuncAmplitude(state.funcGen.amplitude);
    audioEngine.setFuncPhase(state.funcGen.phase);
    audioEngine.setFuncWaveform(state.funcGen.waveform);
    audioEngine.setFuncDcOffset(state.funcGen.dcOffset);
    audioEngine.setFuncDuty(state.funcGen.duty);
  } else {
    // Hard-mute the instrument: func gen, CAL, and file transport
    audioEngine.setPowered(false);
    renderer.clearPhosphor();
    // Reset CAL lamp
    calOn = false;
    const calLed = document.getElementById('btn-cal');
    if (calLed) calLed.classList.remove('active');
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
new Knob(document.getElementById('knob-astig'), {
  min: 0, max: 1, value: 0.5, default: 0.5,
  onChange: (v) => { state.astigmatism = v; },
});
new Knob(document.getElementById('knob-scale'), {
  min: 0, max: 1, value: state.scaleIllum, default: 0.45,
  onChange: (v) => { state.scaleIllum = v; },
});
new Knob(document.getElementById('knob-scanrot'), {
  min: -15, max: 15, value: 0, default: 0,
  onChange: (v) => { state.scanRotation = v; updateReadouts(); },
});
new Knob(document.getElementById('knob-persist'), {
  min: 0, max: 1, value: 0.55, default: 0.55,
  onChange: (v) => { state.persistence = v; },
});

// Beam finder (momentary)
const beamBtn = document.getElementById('btn-beamfinder');
if (beamBtn) {
  const on = () => { state.beamFinder = true; beamBtn.classList.add('active'); };
  const off = () => { state.beamFinder = false; beamBtn.classList.remove('active'); };
  beamBtn.addEventListener('pointerdown', on);
  beamBtn.addEventListener('pointerup', off);
  beamBtn.addEventListener('pointerleave', off);
  beamBtn.addEventListener('pointercancel', off);
}

new ToggleSwitch(document.getElementById('freeze-switch'), (on) => {
  state.freeze = on;
  const led = document.getElementById('freeze-led');
  if (led) led.classList.toggle('on', on);
});

document.getElementById('btn-snapshot')?.addEventListener('click', () => {
  const url = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = url;
  a.download = `graticule-${Date.now()}.png`;
  a.click();
});

// ---------- Cursors / measure ----------
new SelectorSwitch(document.getElementById('sw-cursor-mode'), (v) => {
  state.cursors.mode = v;
  state.cursors.enabled = v !== 'OFF';
  updateReadouts();
});
new SelectorSwitch(document.getElementById('sw-measure-ch'), (v) => {
  state.measure.ch = v;
  updateReadouts();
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
new Knob(document.getElementById('knob-ch1-var'), {
  min: 0.25, max: 1.25, value: 1, default: 1,
  onChange: (v) => { state.ch1.vernier = v; updateReadouts(); },
});
new Knob(document.getElementById('knob-ch2-var'), {
  min: 0.25, max: 1.25, value: 1, default: 1,
  onChange: (v) => { state.ch2.vernier = v; updateReadouts(); },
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
});
new SelectorSwitch(document.getElementById('sw-ch2-coupling'), (v) => {
  state.ch2.coupling = v;
});
new SelectorSwitch(document.getElementById('sw-ch1-probe'), (v) => {
  state.ch1.probe = Number(v);
  updateReadouts();
});
new SelectorSwitch(document.getElementById('sw-ch2-probe'), (v) => {
  state.ch2.probe = Number(v);
  updateReadouts();
});

new ToggleSwitch(document.getElementById('sw-ch1-bw'), (on) => {
  state.ch1.bwLimit = on;
  const led = document.getElementById('ch1-bw-led');
  if (led) led.classList.toggle('on', on);
});
new ToggleSwitch(document.getElementById('sw-ch2-bw'), (on) => {
  state.ch2.bwLimit = on;
  const led = document.getElementById('ch2-bw-led');
  if (led) led.classList.toggle('on', on);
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
new Knob(document.getElementById('knob-time-var'), {
  min: 0.25, max: 1, value: 1, default: 1,
  onChange: (v) => { state.timeVernier = v; updateReadouts(); },
});
new Knob(document.getElementById('knob-hmag'), {
  steps: MAG_FACTORS,
  value: 1,
  onChange: (v) => { state.hMag = v; updateReadouts(); },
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
new Knob(document.getElementById('knob-trig-level'), {
  min: -1, max: 1, value: 0, default: 0,
  onChange: (v) => {
    state.trigger.level = v;
    pipeline.flashTriggerLevel();
    updateReadouts();
  },
});
new Knob(document.getElementById('knob-holdoff'), {
  min: 0, max: 0.8, value: 0, default: 0,
  onChange: (v) => { state.trigger.holdoff = v; updateReadouts(); },
});

new SelectorSwitch(document.getElementById('sw-slope'), (v) => {
  state.trigger.slope = v;
  updateReadouts();
});
new SelectorSwitch(document.getElementById('sw-trig-src'), (v) => {
  state.trigger.source = v;
  updateReadouts();
});
new SelectorSwitch(document.getElementById('sw-trig-coup'), (v) => {
  state.trigger.coupling = v;
});
new SelectorSwitch(document.getElementById('sw-trig-mode'), (v) => {
  state.trigger.mode = v;
  if (v === 'SINGLE') state.trigger.singleArmed = true;
  updateReadouts();
});
new ToggleSwitch(document.getElementById('sw-noise-rej'), (on) => {
  state.trigger.noiseReject = on;
  const led = document.getElementById('noise-led');
  if (led) led.classList.toggle('on', on);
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

document.getElementById('btn-force-trig')?.addEventListener('click', () => {
  state.trigger.forceTrigger = true;
  state.trigger.triggered = true;
});

// ---------- CAL ----------
document.getElementById('btn-cal')?.addEventListener('click', () => {
  ensureAudio();
  calOn = !calOn;
  audioEngine.setCal(calOn);
});

// ---------- Function generator ----------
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

new Knob(document.getElementById('knob-func-dc'), {
  min: -1, max: 1, value: 0, default: 0,
  onChange: (v) => {
    ensureAudio();
    audioEngine.setFuncDcOffset(v);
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

new Knob(document.getElementById('knob-func-duty'), {
  min: 0.05, max: 0.95, value: 0.5, default: 0.5,
  onChange: (v) => {
    ensureAudio();
    audioEngine.setFuncDuty(v);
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

new ToggleSwitch(document.getElementById('btn-loop'), (on) => {
  ensureAudio();
  audioEngine.setLoop(on);
  const led = document.getElementById('loop-led');
  if (led) led.classList.toggle('on', on);
});

new ToggleSwitch(document.getElementById('btn-swap'), (on) => {
  ensureAudio();
  audioEngine.setSwapLR(on);
  const led = document.getElementById('swap-led');
  if (led) led.classList.toggle('on', on);
});

new Knob(document.getElementById('knob-rate'), {
  min: 0.5, max: 2, value: 1, default: 1,
  onChange: (v) => {
    ensureAudio();
    audioEngine.setPlaybackRate(v);
    updateReadouts();
  },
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
setInterval(updateTransportUI, 200);

// ---------- Init ----------
async function boot() {
  updateReadouts();
  pipeline.start();

  const startAudio = () => {
    ensureAudio();
    audioEngine.setFuncEnabled(state.funcGen.enabled);
    window.removeEventListener('pointerdown', startAudio);
    window.removeEventListener('keydown', startAudio);
  };
  window.addEventListener('pointerdown', startAudio);
  window.addEventListener('keydown', startAudio);

  try {
    await audioEngine.init();
  } catch (_) { /* wait for gesture */ }
}

boot();

window.Graticule = { state, audioEngine, pipeline, renderer };
