/**
 * Trigger engine — software trigger on raw time-domain PCM.
 * Supports slope, level, AC coupling, holdoff, and noise reject.
 */

/**
 * @param {Float32Array} samples
 * @param {object} opts
 * @param {number} opts.level
 * @param {'rising'|'falling'} opts.slope
 * @param {number} opts.prewave
 * @param {number} opts.length
 * @param {number} opts.holdoff   samples to skip after trigger (0 = none)
 * @param {boolean} opts.noiseReject
 * @returns {{ index: number, found: boolean, data: Float32Array }}
 */
export function findTrigger(samples, {
  level = 0,
  slope = 'rising',
  prewave = 0,
  length = samples.length,
  holdoff = 0,
  noiseReject = false,
}) {
  const n = samples.length;
  if (n < 4) {
    return { index: 0, found: false, data: samples.slice(0) };
  }

  const start = Math.min(Math.max(prewave + Math.floor(holdoff), 1), n - 2);
  const end = n - 2;

  const crossing = (i) => {
    const prev = samples[i - 1];
    const curr = samples[i];
    if (slope === 'rising') return prev < level && curr >= level;
    return prev > level && curr <= level;
  };

  // Hysteresis band for noise reject — require an extra confirming edge
  const hyst = noiseReject ? Math.max(Math.abs(level) * 0.08, 0.01) : 0;

  for (let i = start; i <= end; i++) {
    if (!crossing(i)) continue;

    if (noiseReject) {
      // Confirm: signal must leave the hysteresis band then cross again
      const dir = slope === 'rising' ? 1 : -1;
      const confirmAt = dir === 1 ? level - hyst : level + hyst;
      let ok = false;
      for (let j = i + 1; j < Math.min(i + 64, n - 1); j++) {
        const p = samples[j - 1];
        const c = samples[j];
        const leftBand = dir === 1 ? p < confirmAt && c >= confirmAt : p > confirmAt && c <= confirmAt;
        if (leftBand) { ok = true; break; }
      }
      if (!ok) continue;
    }

    const prev = samples[i - 1];
    const curr = samples[i];
    const denom = curr - prev;
    let frac = 0;
    if (Math.abs(denom) > 1e-12) frac = (level - prev) / denom;
    const exact = i - 1 + Math.min(Math.max(frac, 0), 1);
    const trigIndex = Math.round(exact);

    const out = new Float32Array(length);
    const srcStart = trigIndex - prewave;
    for (let k = 0; k < length; k++) {
      const idx = srcStart + k;
      out[k] = idx >= 0 && idx < n ? samples[idx] : 0;
    }
    return { index: trigIndex, found: true, data: out };
  }

  return { index: 0, found: false, data: samples.slice(0, Math.min(length, n)) };
}

/**
 * AC / GND / DC coupling.
 * GND → flat reference; AC → remove DC; DC → passthrough.
 */
export function processChannel(raw, coupling, voltsPerDiv, position = 0, extraGain = 1) {
  const n = raw.length;
  const out = new Float32Array(n);

  if (coupling === 'GND') {
    const offset = position * 0.5;
    for (let i = 0; i < n; i++) out[i] = offset;
    return out;
  }

  let mean = 0;
  if (coupling === 'AC') {
    for (let i = 0; i < n; i++) mean += raw[i];
    mean /= n;
  }

  // 8 major divisions tall → half-height = 4 divisions
  const divScale = 4 * Math.max(voltsPerDiv, 1e-6) / Math.max(extraGain, 1e-6);

  for (let i = 0; i < n; i++) {
    out[i] = (raw[i] - mean) / divScale + position * 0.5;
  }
  return out;
}

/** Simple one-pole lowpass (bandwidth limit) */
export function bandwidthLimit(buf, sampleRate, cutoffHz) {
  const dt = 1 / sampleRate;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const a = dt / (rc + dt);
  let y = buf.length ? buf[0] : 0;
  for (let i = 0; i < buf.length; i++) {
    y += a * (buf[i] - y);
    buf[i] = y;
  }
  return buf;
}

/** Remove DC for trigger analysis when trigger coupling = AC */
export function removeDC(buf) {
  let mean = 0;
  for (let i = 0; i < buf.length; i++) mean += buf[i];
  mean /= buf.length || 1;
  const out = new Float32Array(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = buf[i] - mean;
  return out;
}

/** Window of samples for a given timebase (with mag zoom around center) */
export function sliceTimeWindow(source, timePerDivMs, sampleRate, mag = 1, hPosition = 0) {
  const windowSec = ((timePerDivMs / 1000) * 10) / Math.max(mag, 1);
  const want = Math.min(source.length, Math.max(64, Math.round(windowSec * sampleRate)));

  // Horizontal position shifts the window start
  const offset = Math.round(hPosition * (source.length - want) * 0.5);
  let start = source.length - want + offset;
  start = Math.min(Math.max(start, 0), Math.max(0, source.length - want));
  return source.subarray(start, start + want);
}

/** Basic waveform measurements from a display buffer (normalized -1..1) */
export function measureWaveform(buf, timeWindowMs) {
  let vmin = Infinity, vmax = -Infinity, sum2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i];
    if (v < vmin) vmin = v;
    if (v > vmax) vmax = v;
    sum2 += v * v;
  }
  const vpp = vmax - vmin;
  const vrms = Math.sqrt(sum2 / Math.max(buf.length, 1));

  // Frequency via rising zero-crossings
  let crossings = 0;
  let first = -1, last = -1;
  for (let i = 1; i < buf.length; i++) {
    if (buf[i - 1] < 0 && buf[i] >= 0) {
      crossings++;
      if (first < 0) first = i;
      last = i;
    }
  }
  let freq = 0;
  let period = 0;
  if (crossings >= 2 && last > first) {
    const cycles = crossings - 1;
    const samplesPerCycle = (last - first) / cycles;
    period = (samplesPerCycle / Math.max(buf.length - 1, 1)) * timeWindowMs / 1000;
    freq = period > 0 ? 1 / period : 0;
  }

  return {
    vmin: isFinite(vmin) ? vmin : 0,
    vmax: isFinite(vmax) ? vmax : 0,
    vpp,
    vrms,
    freq,
    period,
  };
}
