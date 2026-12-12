/** Central application state for Graticule oscilloscope */

export const VOLTS_PER_DIV = [5, 2, 1, 0.5, 0.2, 0.1, 0.05];
export const TIME_PER_DIV_MS = [50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1];

export const state = {
  power: false,
  intensity: 0.72,
  focus: 0.55,
  scaleIllum: 0.45,

  ch1: {
    voltsPerDiv: 1,
    position: 0,
    coupling: 'DC',
    source: 'FUNC',
  },
  ch2: {
    voltsPerDiv: 1,
    position: 0,
    coupling: 'DC',
    source: 'FUNC',
  },

  verticalMode: 'CH1', // CH1 | CH2 | DUAL | ADD | INVERT

  timePerDiv: 1, // ms
  hPosition: 0,
  xyMode: false,

  trigger: {
    level: 0,
    slope: 'rising',
    source: 'CH1',
    mode: 'AUTO',
    triggered: false,
    singleArmed: false,
    lastSweep: null,
  },

  funcGen: {
    enabled: true,
    waveform: 'sine',
    frequency: 1000,
    amplitude: 0.8,
    phase: 0,
  },

  audio: {
    fileName: null,
    duration: 0,
    currentTime: 0,
    playing: false,
    muted: false,
    monitorVolume: 0.5,
  },

  // Sample rate (updated when AudioContext starts)
  sampleRate: 48000,

  // Latest processed display samples (Float32Array pairs)
  // screenY normalized -1..1 after coupling/position
  display: {
    ch1: new Float32Array(1024),
    ch2: new Float32Array(1024),
    n: 0,
    valid: false,
  },
};

/** Listeners for UI readouts */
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
  if (hz >= 1000) return `${(hz / 1000).toFixed(2)} kHz`;
  return `${Math.round(hz)} Hz`;
}

export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
