import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const banner = readFileSync(new URL("./worklet-decoder-banner.js", import.meta.url), "utf8");

class TestMessagePort {
  constructor() { this.messages = []; }
  postMessage(message) { this.messages.push(message); }
  start() {}
}

function createHarness() {
  const processors = new Map();
  const worklet = {
    AudioWorkletProcessor: class {
      constructor() { this.port = new TestMessagePort(); }
    },
    MessagePort: TestMessagePort,
    WebAssembly,
    currentFrame: 0,
    sampleRate: 44_100,
    registerProcessor: (name, processor) => processors.set(name, processor),
  };
  runInNewContext(banner, worklet);
  return { processors, worklet };
}

test("armed meter targets voice 2, starts at play, and rejects mixed-voice output", () => {
  const { processors, worklet } = createHarness();
  const source = {
    position: 0,
    playing: false,
    loop: false,
    lengthTicks: 120,
    lengthFrames: 88_200,
    midi: {
      timeline: [{ tr: 0, ev: 0 }, { tr: 0, ev: 1 }],
      tracks: [{ events: [
        { ticks: 0, type: "noteOn", channel: 0, note: 60, velocity: 100 },
        { ticks: 960, type: "noteOff", channel: 0, note: 60, velocity: 0 },
      ] }],
      midiTicksToSeconds: (ticks) => ticks / 960,
    },
  };
  class FakePcmProcessor extends worklet.AudioWorkletProcessor {
    constructor() {
      super();
      this.sink = {
        voices: new Map([[2, { source, lengthTicks: 120 }]]),
        handle(message) {
          if (message.kind !== "play") return;
          source.position = message.positionTicks * 735;
          source.playing = true;
          source.loop = message.loop;
        },
      };
    }
    process(_inputs, outputs) {
      const [left, right] = outputs[0];
      left.fill(0);
      right.fill(0);
      right[5] = 0.5;
      source.position += left.length;
      const competitor = this.sink.voices.get(1)?.source;
      if (competitor !== undefined) competitor.playing = false;
      return true;
    }
  }
  worklet.registerProcessor("tkr-pcm-processor", FakePcmProcessor);
  const processor = new (processors.get("tkr-pcm-processor"))();
  const meter = new (processors.get("decoder-probe-meter"))();
  worklet.currentFrame = 0;
  meter.port.onmessage({ data: { kind: "arm", voice: 2, frames: 256, firstWindowFrames: 128 } });
  assert.equal(meter.port.messages.at(-1).kind, "armed");
  assert.equal(meter.port.messages.at(-1).frame, 0);
  assert.equal(meter.port.messages.at(-1).voice, 2);

  const silence = () => [[new Float32Array(128), new Float32Array(128)]];
  worklet.currentFrame = 0;
  meter.process(silence());
  assert.equal(meter.port.messages.some((message) => message.kind === "measured"), false);

  worklet.currentFrame = 1024;
  processor.sink.handle({ kind: "play", voice: 1, loop: true, positionTicks: 0 });
  assert.equal(meter.waitingForPlay, true);
  assert.equal(processor.port.messages.some((message) => message.kind === "probe.play-handled"), false);
  processor.sink.handle({ kind: "play", voice: 2, loop: true, positionTicks: 0 });
  const play = processor.port.messages.at(-1);
  assert.equal(play.kind, "probe.play-handled");
  assert.equal(play.frame, 1024);
  assert.equal(play.cursorFrames, 0);
  assert.equal(play.cursorTicks, 0);
  assert.equal(play.playing, true);
  assert.equal(play.loop, true);
  assert.equal(play.lengthTicks, 120);
  assert.deepEqual(play.midiTimeline.map(({ tick }) => tick), [0, 960]);
  assert.equal(play.midiTimeline[0].note, 60);
  assert.equal(play.midiTimeline[0].velocity, 100);

  const left = new Float32Array(128);
  const right = new Float32Array(128);
  processor.process([], [[left, right]], {});
  const onset = processor.port.messages.at(-1);
  assert.equal(onset.kind, "probe.first-nonzero");
  assert.equal(onset.frame, 1029);
  assert.equal(onset.cursorFramesAtSample, 5);
  assert.equal(onset.sample, 0.5);

  worklet.currentFrame = 1024;
  meter.process(silence());
  worklet.currentFrame = 1152;
  meter.process(silence());
  const measured = meter.port.messages.at(-1);
  assert.equal(measured.kind, "measured");
  assert.equal(measured.playHandledFrame, 1024);
  assert.equal(measured.startFrame, 1024);
  assert.equal(measured.renderQuantumSize, 128);
  assert.equal(measured.playVoice, 2);
  assert.equal(measured.voiceIsolated, true);

  worklet.currentFrame = 2048;
  meter.port.onmessage({ data: { kind: "arm", voice: 2, frames: 128, firstWindowFrames: 128 } });
  processor.sink.voices.set(1, { source: { playing: true } });
  processor.sink.handle({ kind: "play", voice: 2, loop: true, positionTicks: 0 });
  processor.process([], [[new Float32Array(128), new Float32Array(128)]], {});
  assert.equal(processor.sink.voices.get(1).source.playing, false);
  meter.process(silence());
  const mixedVoiceCapture = meter.port.messages.at(-1);
  assert.equal(mixedVoiceCapture.kind, "measured");
  assert.equal(mixedVoiceCapture.voiceIsolated, false);
});
