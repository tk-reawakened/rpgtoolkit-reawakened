import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const banner = readFileSync(new URL("./worklet-decoder-banner.js", import.meta.url), "utf8");

function createMeter() {
  class TestMessagePort {
    constructor() {
      this.messages = [];
      this.handler = null;
    }
    get onmessage() { return this.handler; }
    set onmessage(handler) { this.handler = handler; }
    postMessage(message) { this.messages.push(message); }
  }
  const processors = new Map();
  const worklet = {
    AudioWorkletProcessor: class {
      constructor() { this.port = new TestMessagePort(); }
    },
    MessagePort: TestMessagePort,
    WebAssembly,
    currentFrame: 0,
    registerProcessor: (name, processor) => processors.set(name, processor),
  };
  runInNewContext(banner, worklet);
  return {
    meter: new (processors.get("decoder-probe-meter"))(),
    setCurrentFrame(frame) { worklet.currentFrame = frame; },
  };
}

function render(meter, setCurrentFrame, frames) {
  for (let frame = 0; frame < frames; frame += 128) {
    setCurrentFrame(frame);
    meter.process([[new Float32Array(128), new Float32Array(128)]]);
  }
  return meter.port.messages.at(-1);
}

test("worklet meter separates one capture's first window from later PCM and rejects silence", () => {
  const { meter, setCurrentFrame } = createMeter();
  const frames = 24_128;
  meter.port.onmessage({ data: {
    kind: "measure-control",
    frames,
    firstWindowFrames: 24_000,
    control: { silenceFrames: 24_000, level: 0.25 },
  } });
  const delayed = render(meter, setCurrentFrame, frames);
  assert.equal(delayed.firstWindowEnergy, 0);
  assert.equal(delayed.lateWindowEnergy, 64);
  assert.equal(delayed.energy, 64);
  assert.equal(delayed.startFrame, 0);
  assert.equal(delayed.endFrame, frames);
  const progress = meter.port.messages.filter((message) => message.kind === "measurement-progress");
  assert.ok(progress.length > 0);
  assert.ok(progress[0].frames >= 24_000);
  assert.equal(meter.port.messages.at(-1).kind, "measured");

  meter.port.onmessage({ data: { kind: "measure", frames: 24_000, firstWindowFrames: 24_000 } });
  const silent = render(meter, setCurrentFrame, 24_000);
  assert.equal(silent.firstWindowEnergy, 0);
  assert.equal(silent.lateWindowEnergy, 0);
  assert.equal(silent.energy, 0);
});
