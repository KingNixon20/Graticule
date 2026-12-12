# Graticule

**Photorealistic vintage analog CRT oscilloscope in the browser.**

Graticule is a single-page web application that recreates a Tektronix/HP-era dual-trace laboratory oscilloscope — brushed metal chassis, P31 green phosphor CRT with true persistence afterglow, tactile front-panel knobs, and a real software trigger — wired to the Web Audio API so you can probe live waveforms, stereo MP3s, and Lissajous X-Y figures.

![Model 204A front panel](docs/screenshot.png)

## Features

### CRT display
- Etched 10×8 graticule with minor sub-ticks and controllable backlight
- P31 phosphor persistence via an offscreen accumulation buffer with exponential decay
- Soft bloom / halo around the beam, glass reflection, vignette, scanlines
- Power-on warm-up: the beam expands from a dot to a full trace

### Signal sources
- **Internal function generator** — sine, square, triangle, sawtooth · 20 Hz – 20 kHz · amplitude · CH2 phase offset (for Lissajous)
- **Audio file input** — drag-and-drop or browse `.mp3` / `.wav` / `.ogg` · stereo L→CH1, R→CH2 · transport with play / pause / stop / seek
- **1 kHz CAL** square-wave reference
- Per-channel source select: **FUNC** or **FILE**

### Vertical system
- Dual channel: CH1 (X) and CH2 (Y)
- VOLTS/DIV stepped switch: 50 mV → 5 V
- POSITION, AC / GND / DC coupling
- Display modes: CH1 · CH2 · DUAL · ADD · INVERT CH2

### Horizontal / X-Y
- TIME/DIV stepped switch: 0.1 ms → 50 ms per division
- Horizontal position
- **X-Y mode** — CH1 vs CH2 for true Lissajous and stereo phase plots

### Triggering
- Software trigger on raw time-domain PCM (`getFloatTimeDomainData`)
- Source CH1/CH2 · slope +/− · level with on-screen dashed marker
- Modes: **AUTO** (free-run) · **NORM** (hold until trigger) · **SINGLE** (capture once)
- TRIG'D indicator LED

### Front-panel controls
Custom rotary potentiometers and detent switches:
- Click + drag vertically to rotate
- Mouse wheel to step
- Double-click to reset to default

Includes toggle switches, illuminated pushbuttons, BNC input jacks, ventilation slots, corner screws, and silk-screened panel typography.

## Quick start

```bash
# From the project root
pip install -r requirements.txt
python3 server.py
```

Open **http://localhost:24456/**

```bash
# Options
python3 server.py --host 127.0.0.1 --port 24456 --debug
```

No build step — vanilla ES modules, HTML5 Canvas, and Web Audio.

## Architecture

```
Graticule/
├── index.html              # Instrument chassis, CRT bay, control panels, audio deck
├── css/style.css           # Brushed-metal enclosure, knobs, CRT glass
├── js/
│   ├── main.js             # Control wiring, transport, readouts
│   ├── core/
│   │   ├── state.js        # Shared application state
│   │   └── pipeline.js     # Trigger → process → render loop (60 fps)
│   ├── audio/
│   │   ├── engine.js       # Web Audio graph (func gen, file, monitor, analysers)
│   │   └── trigger.js      # Software trigger, coupling, time-window slice
│   ├── render/
│   │   └── crt.js          # Phosphor accumulation, bloom, graticule, X-Y
│   └── ui/
│       └── knobs.js        # Rotary knobs, multi-position switches, toggles
└── server.py               # Static Flask host (port 24456)
```

| Module | Responsibility |
|--------|----------------|
| `js/audio/engine.js` | AudioContext graph, oscillators, file decode, monitor mix |
| `js/audio/trigger.js` | Threshold crossing search, AC/GND/DC coupling, scaling |
| `js/core/pipeline.js` | Per-frame: capture PCM, trigger, map to screen, draw |
| `js/render/crt.js` | Phosphor decay, bloom, graticule, warm-up, X-Y traces |
| `js/ui/knobs.js` | Pointer-drag / wheel / double-click rotary controls |

## Using the scope

1. Flip **POWER** — watch the beam warm up.
2. Leave the function generator enabled for a steady 1 kHz sine.
3. Turn **FREQUENCY** / **AMPLITUDE** / **PHASE** to shape the tone.
4. Flip **X-Y MODE** and set phase to 90° for a circle; try other angles for ellipses.
5. Drop an MP3 into the audio deck, switch channel sources to **FILE**, and explore stereo phase.
6. Use **TIME/DIV** and **VOLTS/DIV** to fit the waveform on the graticule.
7. In **NORM** / **SINGLE**, set trigger level to freeze repetitive or one-shot events.

## Browser support

Modern Chromium, Firefox, and Safari. Requires Web Audio API and HTML5 Canvas 2D. Audio starts on first user gesture (browser autoplay policy).

## License

MIT
