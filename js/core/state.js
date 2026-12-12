/** Central application state for Graticule oscilloscope */

export const VOLTS_PER_DIV = [5, 2, 1, 0.5, 0.2, 0.1, 0.05];
export const TIME_PER_DIV_MS = [50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1];
export const MAG_FACTORS = [1, 2, 5, 10];

export const state = {
  power: false,
  intensity: 0.72,
  focus: 0.55,
  scaleIllum: 0.45,
  scanRotation: 0,       // degrees -15..15
  astigmatism: 0.5,      // 0..1 trace thickness / softness
  persistence: 0.55,     // 0..1 phosphor decay time
  beamFinder: false,     // compress trace to center while held
  freeze: false,         // hold last sweep

  ch1: {
    voltsPerDiv: 1,
    position: 0,
    coupling: 'DC',
    source: 'FUNC',
    probe: 1,            // 1 or 10
    vernier: 1,          // 0.25..1.25 uncal gain trim
    bwLimit: false,
  },
  ch2: {
    voltsPerDiv: 1,
    position: 0,
    coupling: 'DC',
    source: 'FUNC',
    probe: 1,
    vernier: 1,
    bwLimit: false,
  },

  verticalMode: 'CH1', // CH1 | CH2 | DUAL | CHOP | ADD | SUB | INVERT

  timePerDiv: 1, // ms (calibrated)
  timeVernier: 1, // 0.25..1 uncal sweep speed trim
  hPosition: 0,
  hMag: 1, // 1, 2, 5, 10
  xyMode: false,

  trigger: {
    level: 0,
    slope: 'rising',
    source: 'CH1',
    mode: 'AUTO',
    coupling: 'DC', // DC | AC
    holdoff: 0,     // 0..0.8 fraction of window
    noiseReject: false,
    triggered: false,
    singleArmed: false,
    forceTrigger: false,
  },

  funcGen: {
    enabled: true,
    waveform: 'sine',
    frequency: 1000,
    amplitude: 0.8,
    phase: 0,
    dcOffset: 0,
    duty: 0.5,
  },

  audio: {
    fileName: null,
    duration: 0,
    currentTime: 0,
    playing: false,
    muted: false,
    monitorVolume: 0.5,
    playbackRate: 1,
    loop: false,
    swapLR: false,
  },

  cursors: {
    enabled: true,
    mode: 'OFF', // OFF | V | T | VT
    v1: 0.5,
    v2: -0.5,
    t1: 0.25,
    t2: 0.75,
  },

  measure: {
    ch: 'CH1',
    vpp: 0,
    vrms: 0,
    vmax: 0,
    vmin: 0,
    freq: 0,
    period: 0,
  },

  sampleRate: 48000,

  display: {
    ch1: new Float32Array(1024),
    ch2: new Float32Array(1024),
    raw1: new Float32Array(1024),
    raw2: new Float32Array(1024),
    n: 0,
    valid: false,
    timeWindowMs: 10,
  },
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify(event, payload) {
  for (const fn of listeners) {
    try { fn(event, payload); } catch (e) { console.error(e); }
  }
}

export function fmtVoltsPerDiv(v) {
  if (v >= 1) return `${v % 1 === 0 ? v : v.toFixed(1)} V`;
  return `${Math.round(v * 1000)} mV`;
}

export function fmtTimePerDiv(ms) {
  if (ms >= 1) return `${ms} ms`;
  return `${Math.round(ms * 1000)} µs`;
}

export function fmtFreq(hz) {
  if (!isFinite(hz) || hz <= 0) return '—';
  if (hz >= 1e6) return `${(hz / 1e6).toFixed(3)} MHz`;
  if (hz >= 1000) return `${(hz / 1000).toFixed(2)} kHz`;
  return `${hz.toFixed(1)} Hz`;
}

export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtVolt(v) {
  const a = Math.abs(v);
  if (a >= 1) return `${v.toFixed(3)} V`;
  return `${(v * 1000).toFixed(1)} mV`;
}

/** Effective volts/div after probe attenuation and vernier */
export function effectiveVoltsDiv(ch) {
  return ch.voltsPerDiv * ch.probe * (1 / Math.max(ch.vernier, 0.05));
}

/** Effective time/div after vernier */
export function effectiveTimeDiv() {
  return state.timePerDiv / Math.max(state.timeVernier, 0.05);
}
