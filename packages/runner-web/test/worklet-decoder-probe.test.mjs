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
  dispatch(data) {
    for (const listener of this.listeners) listener({ data });
  }
}

class FakeTimers {
  currentTime = 0;
  nextId = 0;
  pending = new Map();
  now = () => this.currentTime;
  constructor({ truncateDelays = false } = {}) {
    this.truncateDelays = truncateDelays;
  }
  setTimeout = (callback, delay) => {
    const id = this.nextId++;
    const effectiveDelay = this.truncateDelays ? Math.trunc(delay) : delay;
    this.pending.set(id, { callback, due: this.currentTime + effectiveDelay });
    return id;
  };
  clearTimeout = (id) => this.pending.delete(id);
  advanceBy(milliseconds) {
    const end = this.currentTime + milliseconds;
    while (true) {
      const next = [...this.pending.entries()]
        .filter(([, timer]) => timer.due <= end)
        .sort((left, right) => left[1].due - right[1].due || left[0] - right[0])[0];
      if (!next) break;
      const [id, timer] = next;
      this.pending.delete(id);
      this.currentTime = timer.due;
      timer.callback();
    }
    this.currentTime = end;
  }
  setTime(milliseconds) {
    this.currentTime = milliseconds;
  }
}

function createMeter(port) {
  return { port, context: { sampleRate: 48_000, state: "running", currentTime: 0 } };
}

test("meter waits through bounded progress and returns the full capture", async () => {
  const port = new SilentMessagePort();
  const timers = new FakeTimers();
  const pending = measureCapture(createMeter(port), 48_000, null, 30, timers);
  timers.advanceBy(29);
  port.dispatch({ kind: "measurement-progress", frames: 24_000 });
  timers.advanceBy(29);
  port.dispatch({ kind: "measurement-progress", frames: 48_000 });
  timers.advanceBy(29);
  port.dispatch({
    kind: "measured",
    energy: 0.5,
    firstWindowEnergy: 0.5,
    frames: 48_000,
  });
  const capture = await pending;
  assert.equal(capture.frames, 48_000);
  assert.equal(capture.energy, 0.5);
  assert.equal(timers.currentTime, 87);
  assert.equal(port.listeners.size, 0);
  assert.deepEqual(port.posted, [{ kind: "measure", frames: 48_000, firstWindowFrames: 24_000 }]);
});

test("fractional deadlines survive browser-style setTimeout truncation", async () => {
  const port = new SilentMessagePort();
  const timers = new FakeTimers({ truncateDelays: true });
  const pending = measureCapture(createMeter(port), 48_000, null, 30, timers);
  timers.setTime(29.25);
  port.dispatch({ kind: "measurement-progress", frames: 12_000 });
  timers.setTime(58.5);
  port.dispatch({ kind: "measurement-progress", frames: 24_000 });
  timers.setTime(87.25);
  port.dispatch({ kind: "measurement-progress", frames: 36_000 });
  timers.advanceBy(2);
  timers.setTime(89.75);
  port.dispatch({ kind: "measured", energy: 0.5, frames: 48_000 });
  assert.equal((await pending).frames, 48_000);
  assert.equal(port.listeners.size, 0);
  assert.equal(timers.pending.size, 0);
});

test("meter progress cannot extend the capture beyond its absolute deadline", async () => {
  const port = new SilentMessagePort();
  const timers = new FakeTimers();
  const pending = measureCapture(createMeter(port), 96_000, null, 30, timers);
  timers.advanceBy(29);
  port.dispatch({ kind: "measurement-progress", frames: 24_000 });
  timers.advanceBy(29);
  port.dispatch({ kind: "measurement-progress", frames: 48_000 });
  timers.advanceBy(29);
  port.dispatch({ kind: "measurement-progress", frames: 72_000 });
  timers.advanceBy(3);
  await assert.rejects(pending, (error) => {
    assert.match(error.message, /worklet meter capture failed/);
    assert.match(error.message, /"meterFramesProcessed":72000/);
    assert.equal(error.cause.message, "worklet did not report measured");
    return true;
  });
  assert.equal(port.listeners.size, 0);
});

test("late progress cannot renew an overdue inactivity deadline", async () => {
  const port = new SilentMessagePort();
  const timers = new FakeTimers();
  const pending = measureCapture(createMeter(port), 48_000, null, 30, timers);
  timers.setTime(31);
  port.dispatch({ kind: "measurement-progress", frames: 24_000 });
  await assert.rejects(pending, (error) => {
    assert.match(error.message, /"meterFramesProcessed":0/);
    assert.equal(error.cause.message, "worklet did not report measured");
    return true;
  });
  assert.equal(port.listeners.size, 0);
  assert.equal(timers.pending.size, 0);
});

test("meter rejects a terminal response at the absolute deadline", async () => {
  const port = new SilentMessagePort();
  const timers = new FakeTimers();
  const pending = measureCapture(createMeter(port), 48_000, null, 30, timers);
  timers.advanceBy(29);
  port.dispatch({ kind: "measurement-progress", frames: 12_000 });
  timers.advanceBy(29);
  port.dispatch({ kind: "measurement-progress", frames: 24_000 });
  timers.advanceBy(29);
  port.dispatch({ kind: "measurement-progress", frames: 36_000 });
  timers.setTime(90);
  port.dispatch({ kind: "measured", energy: 0.5, frames: 48_000 });
  await assert.rejects(pending, (error) => {
    assert.equal(error.cause.message, "worklet did not report measured");
    return true;
  });
  assert.equal(port.listeners.size, 0);
});

test("duplicate, backward, and out-of-range progress do not reset the inactivity timeout", async () => {
  const port = new SilentMessagePort();
  const timers = new FakeTimers();
  const pending = measureCapture(createMeter(port), 48_000, null, 30, timers);
  timers.advanceBy(29);
  port.dispatch({ kind: "measurement-progress", frames: 24_000 });
  timers.advanceBy(29);
  port.dispatch({ kind: "measurement-progress", frames: 24_000 });
  port.dispatch({ kind: "measurement-progress", frames: 12_000 });
  port.dispatch({ kind: "measurement-progress", frames: 48_001 });
  port.dispatch({ kind: "measurement-progress", frames: Number.MAX_SAFE_INTEGER + 1 });
  timers.advanceBy(1);
  await assert.rejects(pending, (error) => {
    assert.match(error.message, /"meterFramesProcessed":24000/);
    assert.equal(error.cause.message, "worklet did not report measured");
    return true;
  });
  assert.equal(port.listeners.size, 0);
});

test("meter rejects a terminal response that does not contain the full capture", async () => {
  const port = new SilentMessagePort();
  const pending = measureCapture(createMeter(port), 48_000, null, 30, new FakeTimers());
  port.dispatch({ kind: "measured", energy: 0.5, frames: 47_999 });
  await assert.rejects(pending, (error) => {
    assert.match(error.cause.message, /incomplete capture: 47999 of 48000 frames/);
    return true;
  });
  assert.equal(port.listeners.size, 0);
});

test("meter no-reply timeout rejects with diagnostics and removes its listener", async () => {
  const port = new SilentMessagePort();
  const timers = new FakeTimers();
  const pending = measureCapture(createMeter(port), 128, null, 5, timers);
  timers.advanceBy(5);
  await assert.rejects(pending, (error) => {
    assert.match(error.message, /worklet meter capture failed/);
    assert.match(error.message, /"frames":128/);
    assert.equal(error.cause.message, "worklet did not report measured");
    return true;
  });
  assert.equal(port.listeners.size, 0);
  assert.deepEqual(port.posted, [{ kind: "measure", frames: 128, firstWindowFrames: 128 }]);
});

