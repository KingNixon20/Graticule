/**
 * Web Audio graph for Graticule.
 * Sources: internal function generator (with phase-offset dual channel)
 *          and stereo file playback (L→CH1, R→CH2).
 */

import { state, notify } from '../core/state.js';

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;

    // File playback
    this.fileBuffer = null;
    this.fileSource = null;
    this.gainFile = null;

    // Function generator
    this.osc1 = null;
    this.osc2 = null;
    this.gainFunc = null;
    this.phaseDelay = null;
    this.dcOffsetNode = null;
    this.dutyWave = null;

    // Analysis
    this.analyser1 = null;
    this.analyser2 = null;
    this.splitter = null;
    this.monitorGain = null;

    // Per-channel source routing gains (FUNC vs FILE)
    this.ch1FuncGain = null;
    this.ch2FuncGain = null;
    this.ch1FileGain = null;
    this.ch2FileGain = null;
    this.fileSplitter = null;

    // Scratch buffers
    this.buf1 = new Float32Array(4096);
    this.buf2 = new Float32Array(4096);

    // Continuous history ring for trigger / slow timebase
    this.history1 = new Float32Array(48000);
    this.history2 = new Float32Array(48000);
    this.historyWrite = 0;
    this.historyLen = 0;
    this.historySize = 48000;

    // CAL
    this.calOsc = null;
    this.calGain = null;

    this._raf = null;
  }

  async init() {
    if (this.ctx) return;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx({ latencyHint: 'interactive' });
    state.sampleRate = this.ctx.sampleRate;

    // Resize history to ~1 second
    this.historySize = Math.max(48000, Math.ceil(this.ctx.sampleRate));
    this.history1 = new Float32Array(this.historySize);
    this.history2 = new Float32Array(this.historySize);

    // Monitor / master
    this.monitorGain = this.ctx.createGain();
    this.monitorGain.gain.value = state.audio.monitorVolume * (state.audio.muted ? 0 : 1);
    // Power gate — hard-mutes the whole instrument when the scope is OFF
    this.powerGain = this.ctx.createGain();
    this.powerGain.gain.value = state.power ? 1 : 0;
    this.monitorGain.connect(this.powerGain);
    this.powerGain.connect(this.ctx.destination);

    // Function generator chain
    this.gainFunc = this.ctx.createGain();
    this.gainFunc.gain.value = state.funcGen.enabled ? state.funcGen.amplitude : 0;

    this.phaseDelay = this.ctx.createDelay(0.05);
    this.phaseDelay.delayTime.value = 0;

    // DC offset for function generator
    this.dcOffsetNode = this.ctx.createConstantSource();
    this.dcOffsetNode.offset.value = state.funcGen.dcOffset;
    this.dcOffsetNode.start();

    // Split func into CH1 / CH2 paths
    this.osc1 = this.ctx.createOscillator();
    this.osc2 = this.ctx.createOscillator();
    this.osc1.type = state.funcGen.waveform;
    this.osc2.type = state.funcGen.waveform;
    this.osc1.frequency.value = state.funcGen.frequency;
    this.osc2.frequency.value = state.funcGen.frequency;

    const funcSplit = this.ctx.createChannelSplitter(2);
    // Mono osc → both channels via merger then split, or just two gains
    const funcMerge = this.ctx.createChannelMerger(2);
    this.osc1.connect(funcMerge, 0, 0);
    this.osc2.connect(this.phaseDelay);
    this.phaseDelay.connect(funcMerge, 0, 1);
    funcMerge.connect(this.gainFunc);
    this.dcOffsetNode.connect(funcMerge, 0, 0);
    this.dcOffsetNode.connect(funcMerge, 0, 1);

    // File / audio input path
    this.gainFile = this.ctx.createGain();
    this.gainFile.gain.value = 1;

    // Per-channel source mixers: each analyser gets FUNC or FILE per CH source switch
    this.ch1FuncGain = this.ctx.createGain();
    this.ch2FuncGain = this.ctx.createGain();
    this.ch1FileGain = this.ctx.createGain();
    this.ch2FileGain = this.ctx.createGain();
    this.ch1FuncGain.gain.value = 1;
    this.ch2FuncGain.gain.value = 1;
    this.ch1FileGain.gain.value = 0;
    this.ch2FileGain.gain.value = 0;

    // Split func stereo → CH1/CH2 analysis taps
    this.funcSplitter = this.ctx.createChannelSplitter(2);
    this.gainFunc.connect(this.funcSplitter);
    this.funcSplitter.connect(this.ch1FuncGain, 0);
    this.funcSplitter.connect(this.ch2FuncGain, 1);

    // Split file stereo → CH1/CH2 analysis taps
    this.fileSplitter = this.ctx.createChannelSplitter(2);
    this.gainFile.connect(this.fileSplitter);
    this.fileSplitter.connect(this.ch1FileGain, 0);
    this.fileSplitter.connect(this.ch2FileGain, 1);

    // Per-channel analysis buses
    this.ch1Bus = this.ctx.createGain();
    this.ch2Bus = this.ctx.createGain();
    this.ch1FuncGain.connect(this.ch1Bus);
    this.ch1FileGain.connect(this.ch1Bus);
    this.ch2FuncGain.connect(this.ch2Bus);
    this.ch2FileGain.connect(this.ch2Bus);

    this.analyser1 = this.ctx.createAnalyser();
    this.analyser2 = this.ctx.createAnalyser();
    this.analyser1.fftSize = 4096;
    this.analyser2.fftSize = 4096;
    this.analyser1.smoothingTimeConstant = 0;
    this.analyser2.smoothingTimeConstant = 0;

    this.ch1Bus.connect(this.analyser1);
    this.ch2Bus.connect(this.analyser2);

    // Merge analysis buses back to stereo for monitor
    this.analysisBus = this.ctx.createGain();
    this.analysisBus.gain.value = 1;
    this.ch1Bus.connect(this.analysisBus);
    this.ch2Bus.connect(this.analysisBus);

    // Also monitor file + func directly so user always hears sources at low mix
    // (monitor is the deck speaker; analysis buses already carry selected sources)
    this.analysisBus.connect(this.monitorGain);
    // File monitor (so scrubbing/playing is audible even if channels route to FUNC)
    this.gainFile.connect(this.monitorGain);

    // CAL 1 kHz square
    this.calOsc = this.ctx.createOscillator();
    this.calOsc.type = 'square';
    this.calOsc.frequency.value = 1000;
    this.calGain = this.ctx.createGain();
    this.calGain.gain.value = 0;
    this.calOsc.connect(this.calGain);
    // CAL feeds CH1 analysis path as well
    this.calGain.connect(this.analysisBus);
    this.calGain.connect(this.monitorGain);
    this.calOsc.start();

    this.osc1.start();
    this.osc2.start();

    // Push current UI state onto nodes (in case init happens after knob moves)
    this.setFuncWaveform(state.funcGen.waveform);
    this.setFuncFrequency(state.funcGen.frequency);
    this.setFuncAmplitude(state.funcGen.amplitude);
    this.setFuncPhase(state.funcGen.phase);
    this.gainFunc.gain.value = state.funcGen.enabled ? state.funcGen.amplitude : 0;
    this.monitorGain.gain.value = state.audio.muted ? 0 : state.audio.monitorVolume;

    this.ready = true;
    this._pump();
    notify('audio-ready');
  }

  async resume() {
    try {
      if (!this.ctx) await this.init();
      if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume();
    } catch (e) {
      console.warn('AudioEngine.resume', e);
    }
    return this.ready && this.ctx && this.ctx.state === 'running';
  }

  /** Power the instrument on/off — cuts all audio when off */
  setPowered(on) {
    state.power = !!on;
    if (!this.ctx) return;

    const t = this.ctx.currentTime;

    if (this.powerGain) {
      this.powerGain.gain.cancelScheduledValues(t);
      this.powerGain.gain.value = on ? 1 : 0;
    }

    if (!on) {
      // Silence function generator and CAL, pause any file transport
      if (this.gainFunc) {
        this.gainFunc.gain.cancelScheduledValues(t);
        this.gainFunc.gain.value = 0;
      }
      if (this.calGain) {
        this.calGain.gain.cancelScheduledValues(t);
        this.calGain.gain.value = 0;
      }
      if (state.audio.playing) {
        this._resumeFileAfterPower = true;
        this.pause();
      } else {
        this._resumeFileAfterPower = false;
      }
    } else {
      // Restore function generator / CAL / transport
      if (this.gainFunc) {
        this.gainFunc.gain.cancelScheduledValues(t);
        this.gainFunc.gain.value = state.funcGen.enabled ? state.funcGen.amplitude : 0;
      }
      if (this.calGain) {
        // CAL is momentary; leave off unless user re-engages
        this.calGain.gain.value = 0;
      }
      if (this._resumeFileAfterPower && this.fileBuffer) {
        this._resumeFileAfterPower = false;
        this.play();
      }
    }

    notify('power', on);
  }

  /* ---------- Function generator ---------- */

  setFuncEnabled(on) {
    state.funcGen.enabled = on;
    if (!this.gainFunc) return;
    this.gainFunc.gain.cancelScheduledValues(this.ctx.currentTime);
    this.gainFunc.gain.value = on ? state.funcGen.amplitude : 0;
  }

  setFuncWaveform(type) {
    state.funcGen.waveform = type;
    if (!this.osc1) return;
    if (type === 'square' && Math.abs(state.funcGen.duty - 0.5) > 0.01) {
      this._applyDutyWave();
      return;
    }
    this.osc1.type = type;
    this.osc2.type = type;
  }

  _applyDutyWave() {
    if (!this.ctx || !this.osc1) return;
    const duty = Math.min(Math.max(state.funcGen.duty, 0.05), 0.95);
    const n = 40;
    const real = new Float32Array(n);
    const imag = new Float32Array(n);
    for (let k = 1; k < n; k++) {
      imag[k] = (2 / (k * Math.PI)) * Math.sin(Math.PI * k * duty);
    }
    const wave = this.ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    this.osc1.setPeriodicWave(wave);
    this.osc2.setPeriodicWave(wave);
    state.funcGen.waveform = 'square';
  }

  setFuncDuty(d) {
    state.funcGen.duty = d;
    if (!this.osc1) return;
    if (state.funcGen.waveform === 'square') {
      if (Math.abs(d - 0.5) > 0.01) this._applyDutyWave();
      else {
        this.osc1.type = 'square';
        this.osc2.type = 'square';
      }
    }
  }

  setFuncDcOffset(v) {
    state.funcGen.dcOffset = v;
    if (!this.dcOffsetNode) return;
    this.dcOffsetNode.offset.cancelScheduledValues(this.ctx.currentTime);
    this.dcOffsetNode.offset.value = v;
  }

  setFuncFrequency(hz) {
    state.funcGen.frequency = hz;
    if (!this.osc1) return;
    // Direct value set — setTargetAtTime stacking during knob drags stalls the pitch
    this.osc1.frequency.cancelScheduledValues(this.ctx.currentTime);
    this.osc2.frequency.cancelScheduledValues(this.ctx.currentTime);
    this.osc1.frequency.value = hz;
    this.osc2.frequency.value = hz;
    this._updatePhaseDelay();
  }

  setFuncAmplitude(a) {
    state.funcGen.amplitude = a;
    if (!this.gainFunc) return;
    if (!state.funcGen.enabled) return;
    this.gainFunc.gain.cancelScheduledValues(this.ctx.currentTime);
    this.gainFunc.gain.value = a;
  }

  setFuncPhase(deg) {
    state.funcGen.phase = deg;
    this._updatePhaseDelay();
  }

  _updatePhaseDelay() {
    if (!this.phaseDelay) return;
    const hz = state.funcGen.frequency;
    const phase = state.funcGen.phase / 360;
    const delay = phase / Math.max(hz, 1);
    this.phaseDelay.delayTime.cancelScheduledValues(this.ctx.currentTime);
    this.phaseDelay.delayTime.value = Math.min(Math.max(delay, 0), 0.049);
  }

  /* ---------- CAL ---------- */

  setCal(on) {
    if (!this.calGain) return;
    this.calGain.gain.cancelScheduledValues(this.ctx.currentTime);
    this.calGain.gain.value = on ? 0.4 : 0;
    notify('cal', on);
  }

  /** Route CH1/CH2 analysis inputs: 'FUNC' or 'AUDIO' */
  setChannelSource(ch, source) {
    const isFile = source === 'AUDIO';
    if (ch === 1) {
      if (this.ch1FuncGain) this.ch1FuncGain.gain.value = isFile ? 0 : 1;
      if (this.ch1FileGain) this.ch1FileGain.gain.value = isFile ? 1 : 0;
    } else {
      if (this.ch2FuncGain) this.ch2FuncGain.gain.value = isFile ? 0 : 1;
      if (this.ch2FileGain) this.ch2FileGain.gain.value = isFile ? 1 : 0;
    }
    notify('channel-source', { ch, source });
  }

  /* ---------- File playback ---------- */

  async loadFile(file) {
    await this.resume();
    const buf = await file.arrayBuffer();
    this.fileBuffer = await this.ctx.decodeAudioData(buf.slice(0));
    state.audio.fileName = file.name;
    state.audio.duration = this.fileBuffer.duration;
    state.audio.currentTime = 0;
    state.audio.playing = false;
    notify('file-loaded', { name: file.name, duration: this.fileBuffer.duration });
    return this.fileBuffer;
  }

  play() {
    if (!this.fileBuffer || !this.ctx) return;
    this.stopFileSource();
    this.fileSource = this.ctx.createBufferSource();
    this.fileSource.buffer = this.fileBuffer;
    this.fileSource.connect(this.gainFile);
    this.fileSource.loop = state.audio.loop;
    this.fileSource.playbackRate.value = state.audio.playbackRate;

    const offset = Math.min(state.audio.currentTime || 0, this.fileBuffer.duration - 0.01);
    this.fileSource.start(0, offset);
    this._playStartCtxTime = this.ctx.currentTime;
    this._playStartOffset = offset;
    state.audio.playing = true;
    notify('play');
  }

  pause() {
    if (!state.audio.playing) return;
    if (this.fileSource && this._playStartCtxTime != null) {
      const elapsed = this.ctx.currentTime - this._playStartCtxTime;
      state.audio.currentTime = Math.min(
        this._playStartOffset + elapsed,
        this.fileBuffer ? this.fileBuffer.duration : 0
      );
    }
    this.stopFileSource();
    state.audio.playing = false;
    notify('pause');
  }

  stopFileSource() {
    if (this.fileSource) {
      try { this.fileSource.stop(); } catch (_) { /* already stopped */ }
      try { this.fileSource.disconnect(); } catch (_) {}
      this.fileSource = null;
    }
  }

  stop() {
    this.stopFileSource();
    state.audio.playing = false;
    state.audio.currentTime = 0;
    notify('stop');
  }

  seek(t) {
    if (!this.fileBuffer) return;
    t = Math.min(Math.max(t, 0), this.fileBuffer.duration);
    state.audio.currentTime = t;
    if (state.audio.playing) {
      this.stopFileSource();
      this.fileSource = this.ctx.createBufferSource();
      this.fileSource.buffer = this.fileBuffer;
      this.fileSource.connect(this.gainFile);
      this.fileSource.start(0, t);
      this._playStartCtxTime = this.ctx.currentTime;
      this._playStartOffset = t;
    }
    notify('seek', t);
  }

  setPlaybackRate(r) {
    state.audio.playbackRate = r;
    if (this.fileSource) {
      try { this.fileSource.playbackRate.value = r; } catch (_) {}
    }
  }

  setLoop(on) {
    state.audio.loop = on;
    if (this.fileSource) {
      try { this.fileSource.loop = on; } catch (_) {}
    }
  }

  setSwapLR(on) {
    state.audio.swapLR = on;
    if (!this.ch1FileGain || !this.ch2FileGain || !this.fileSplitter) return;
    // File splitter: output 0 = L, output 1 = R
    try {
      this.fileSplitter.disconnect();
    } catch (_) {}
    const isFile1 = state.ch1.source === 'AUDIO';
    const isFile2 = state.ch2.source === 'AUDIO';
    if (on) {
      this.fileSplitter.connect(this.ch1FileGain, 1);
      this.fileSplitter.connect(this.ch2FileGain, 0);
    } else {
      this.fileSplitter.connect(this.ch1FileGain, 0);
      this.fileSplitter.connect(this.ch2FileGain, 1);
    }
    this.ch1FileGain.gain.value = isFile1 ? 1 : 0;
    this.ch2FileGain.gain.value = isFile2 ? 1 : 0;
  }

  setMonitorVolume(v) {
    state.audio.monitorVolume = v;
    if (!this.monitorGain) return;
    const g = state.audio.muted ? 0 : v;
    this.monitorGain.gain.cancelScheduledValues(this.ctx.currentTime);
    this.monitorGain.gain.value = g;
  }

  setMuted(m) {
    state.audio.muted = m;
    if (!this.monitorGain) return;
    const g = m ? 0 : state.audio.monitorVolume;
    this.monitorGain.gain.cancelScheduledValues(this.ctx.currentTime);
    this.monitorGain.gain.value = g;
    notify('mute', m);
  }

  /* ---------- Analysis / history ---------- */

  _pump() {
    const tick = () => {
      if (!this.ready) return;
      this._pullSamples();
      this._updatePlaybackTime();
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  _pullSamples() {
    const n1 = this.analyser1.fftSize;
    const n2 = this.analyser2.fftSize;
    if (this.buf1.length < n1) this.buf1 = new Float32Array(n1);
    if (this.buf2.length < n2) this.buf2 = new Float32Array(n2);

    this.analyser1.getFloatTimeDomainData(this.buf1);
    this.analyser2.getFloatTimeDomainData(this.buf2);

    // Push into history ring
    const count = Math.min(n1, n2);
    for (let i = 0; i < count; i++) {
      const w = this.historyWrite;
      this.history1[w] = this.buf1[i];
      this.history2[w] = this.buf2[i];
      this.historyWrite = (w + 1) % this.historySize;
    }
    this.historyLen = Math.min(this.historyLen + count, this.historySize);
  }

  _updatePlaybackTime() {
    if (state.audio.playing && this.fileBuffer && this._playStartCtxTime != null) {
      const elapsed = this.ctx.currentTime - this._playStartCtxTime;
      state.audio.currentTime = Math.min(
        this._playStartOffset + elapsed,
        this.fileBuffer.duration
      );
    }
  }

  /** Get contiguous linear history ending at write pointer (oldest→newest) */
  getHistory(channel = 1, length = 4096) {
    const src = channel === 1 ? this.history1 : this.history2;
    const size = this.historySize;
    length = Math.min(length, this.historyLen, size);
    const out = new Float32Array(length);
    // Write pointer points to next slot to write; last written is write-1
    let read = (this.historyWrite - length + size * 2) % size;
    for (let i = 0; i < length; i++) {
      out[i] = src[read];
      read = (read + 1) % size;
    }
    return out;
  }

  /** Latest analysers' raw buffers (fftSize samples) */
  getAnalyserBuffers() {
    return { ch1: this.buf1, ch2: this.buf2 };
  }
}

export const audioEngine = new AudioEngine();
