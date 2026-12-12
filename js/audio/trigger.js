/**
 * Trigger engine — software trigger on raw time-domain PCM.
 * Finds rising/falling threshold crossings so traces lock rock-steady.
 */

/**
 * @param {Float32Array} samples
 * @param {object} opts
 * @param {number} opts.level     trigger threshold (same units as samples, typically -1..1)
 * @param {'rising'|'falling'} opts.slope
 * @param {number} opts.prewave   samples before trigger point to include
 * @param {number} opts.length    total samples to extract
 * @returns {{ index: number, found: boolean, data: Float32Array }}
 */
export function findTrigger(samples, { level = 0, slope = 'rising', prewave = 0, length = samples.length }) {
  const n = samples.length;
  if (n < 4) {
    return { index: 0, found: false, data: samples.slice(0) };
  }

  // Ensure we can start looking from index 1 for crossing
  const start = Math.min(Math.max(prewave, 1), n - 2);
  const end = n - 2;

  for (let i = start; i <= end; i++) {
    const prev = samples[i - 1];
    const curr = samples[i];

    let crossed = false;
    if (slope === 'rising') {
      crossed = prev < level && curr >= level;
    } else {
      crossed = prev > level && curr <= level;
    }

    if (crossed) {
      // Linear interpolation for sub-sample accuracy
      const denom = curr - prev;
      let frac = 0;
      if (Math.abs(denom) > 1e-12) {
        frac = (level - prev) / denom;
      }
      const exact = i - 1 + Math.min(Math.max(frac, 0), 1);
      const trigIndex = Math.round(exact);

      // Extract window: prewave samples before trigger, rest after
      const out = new Float32Array(length);
      const srcStart = trigIndex - prewave;

      for (let k = 0; k < length; k++) {
        const srcIdx = srcStart + k;
        if (srcIdx >= 0 && srcIdx < n) {
          out[k] = samples[srcIdx];
        } else {
          out[k] = 0;
        }
      }

      return { index: trigIndex, found: true, data: out };
    }
  }

  return { index: 0, found: false, data: samples.slice(0, Math.min(length, n)) };
}

/**
 * Process a raw channel buffer through coupling and scaling.
 * @param {Float32Array} raw
 * @param {'AC'|'GND'|'DC'} coupling
 * @param {number} voltsPerDiv
 * @param {number} position  -1..1 vertical offset in divisions * 2.5 roughly
 * @param {number} fullScaleDiv  typically 8 vertical divisions peak-to-peak view
 * @returns {Float32Array} values in screen units (-1..1 for center-to-edge of half-height)
 */
export function processChannel(raw, coupling, voltsPerDiv, position = 0) {
  const n = raw.length;
  const out = new Float32Array(n);

  if (coupling === 'GND') {
    // Flat zero reference line at position
    const offset = position;
    for (let i = 0; i < n; i++) out[i] = offset;
    return out;
  }

  let mean = 0;
  if (coupling === 'AC') {
    for (let i = 0; i < n; i++) mean += raw[i];
    mean /= n;
  }

  // Screen: 8 major divisions tall, 4 above center, 4 below.
  // voltsPerDiv maps voltage to divisions. 1 div = 1/4 of half-height (since 4 divs = half).
  // Actually: half-height (center to edge) = 4 divisions.
  // screenY = voltage / voltsPerDiv / 4  gives -1..1 for ±4 div.
  const divScale = 4 * voltsPerDiv;

  for (let i = 0; i < n; i++) {
    const v = raw[i] - mean;
    out[i] = v / divScale + position * 0.5;
  }
  return out;
}

/**
 * Extract the display window from a ring of recent samples.
 * For timebases longer than the analyser buffer we still use the buffer
 * and show what we have (analyser provides continuous recent PCM).
 *
 * @param {Float32Array} source  recent PCM
 * @param {number} timePerDivMs
 * @param {number} sampleRate
 * @returns {Float32Array} slice sized for the time window (capped to available data)
 */
export function sliceTimeWindow(source, timePerDivMs, sampleRate) {
  // 10 horizontal divisions
  const windowSec = (timePerDivMs / 1000) * 10;
  const want = Math.min(source.length, Math.max(64, Math.round(windowSec * sampleRate)));

  // Return the most recent `want` samples (trigger will re-align)
  const start = source.length - want;
  return source.subarray(start < 0 ? 0 : start);
}
