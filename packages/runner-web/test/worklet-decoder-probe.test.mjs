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
