import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSf2Playback } from "./worklet-decoder-verdict.mjs";

function passingPlayback() {
  return {
    ready: "ready",
    beforeFailureEnergy: 1,
    firstWindowEnergy: 1,
    firstWindowFrames: 24_000,
    lateWindowEnergy: 0,
    energy: 1,
    sampleRate: 44_100,
    captureFrames: 132_300,
    meterArmedFrame: 900,
    playHandledFrame: 1000,
    capturePlayFrame: 1000,
    firstNonzero: { frame: 1005 },
    playToCaptureFrames: 128,
    renderQuantumSize: 128,
    workletDecoderFailure: { code: "audio.decoder-unavailable" },
  };
}

test("acceptance rejects a meter first-window miss despite prompt output onset", () => {
  const playback = passingPlayback();
  playback.firstWindowEnergy = 0;
  playback.lateWindowEnergy = 1;
  playback.energy = 1;
  playback.firstNonzero = { frame: 1005 };
  const verdict = evaluateSf2Playback({ pageDecoderPending: true, playback });
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("first-window-pcm-silent"));
});

test("acceptance rejects late onset even when first-window and full-capture energy are positive", () => {
  const playback = passingPlayback();
  playback.lateWindowEnergy = 1;
  playback.energy = 2;
  playback.firstNonzero = { frame: 2000 };
  const verdict = evaluateSf2Playback({ pageDecoderPending: true, playback });
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("sf2-pcm-onset-missing-or-late"));
});

test("acceptance rejects an all-silent capture", () => {
  const playback = passingPlayback();
  playback.beforeFailureEnergy = 0;
  playback.firstWindowEnergy = 0;
  playback.lateWindowEnergy = 0;
  playback.energy = 0;
  playback.firstNonzero = null;
  const verdict = evaluateSf2Playback({ pageDecoderPending: true, playback });
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("baseline-pcm-silent"));
  assert.ok(verdict.failures.includes("first-window-pcm-silent"));
  assert.ok(verdict.failures.includes("capture-pcm-silent"));
  assert.ok(verdict.failures.includes("sf2-pcm-onset-missing-or-late"));
});

test("acceptance rejects a missing meter reply", () => {
  const verdict = evaluateSf2Playback({ pageDecoderPending: true, playback: null });
  assert.equal(verdict.ok, false);
  assert.deepEqual(verdict.failures, ["missing-playback-measurement"]);
});

test("acceptance rejects a missing or out-of-order worklet play acknowledgement", () => {
  const playback = passingPlayback();
  playback.meterArmedFrame = null;
  const verdict = evaluateSf2Playback({ pageDecoderPending: true, playback });
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("worklet-play-ack-missing-or-misordered"));
});

test("acceptance accepts an early PCM onset with a pre-armed worklet capture", () => {
  const verdict = evaluateSf2Playback({ pageDecoderPending: true, playback: passingPlayback() });
  assert.deepEqual(verdict, { ok: true, failures: [] });
});
