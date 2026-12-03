import assert from "node:assert/strict";
import { test } from "node:test";
import { measureCapture } from "./worklet-decoder-probe.mjs";

class SilentMessagePort {
  listeners = new Set();
  posted = [];
  addEventListener(_kind, listener) { this.listeners.add(listener); }
  removeEventListener(_kind, listener) { this.listeners.delete(listener); }
  postMessage(message) { this.posted.push(message); }
  start() {}
}

class ProgressMessagePort extends SilentMessagePort {
  dispatch(data) {
    for (const listener of this.listeners) listener({ data });
  }
  postMessage(message) {
    super.postMessage(message);
    if (message.kind !== "measure") return;
    setTimeout(() => this.dispatch({ kind: "measurement-progress", frames: 24_000 }), 20);
    setTimeout(() => this.dispatch({
      kind: "measured",
      energy: 0.5,
      firstWindowEnergy: 0.5,
      frames: message.frames,
    }), 40);
  }
}

test("meter waits while audio frames continue to make progress and returns the full capture", async () => {
  const port = new ProgressMessagePort();
  const meter = {
    port,
    context: { sampleRate: 48_000, state: "running", currentTime: 0 },
  };
  const capture = await measureCapture(meter, 48_000, null, 30);
  assert.equal(capture.frames, 48_000);
  assert.equal(capture.energy, 0.5);
  assert.deepEqual(port.posted, [{ kind: "measure", frames: 48_000, firstWindowFrames: 24_000 }]);
});

test("meter no-reply timeout rejects with diagnostics and removes its listener", async () => {
  const port = new SilentMessagePort();
  const meter = {
    port,
    context: { sampleRate: 44_100, state: "running", currentTime: 0 },
  };
  await assert.rejects(measureCapture(meter, 128, null, 5), (error) => {
    assert.match(error.message, /worklet meter timed out/);
    assert.match(error.message, /"frames":128/);
    assert.equal(error.cause.message, "worklet did not report measured");
    return true;
  });
  assert.equal(port.listeners.size, 0);
  assert.deepEqual(port.posted, [{ kind: "measure", frames: 128, firstWindowFrames: 128 }]);
});
