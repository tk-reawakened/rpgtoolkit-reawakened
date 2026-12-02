import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSf2AfterDecoderRejection } from "./worklet-decoder-verdict.mjs";

function passingPlayback() {
  return {
    ready: "ready",
    beforeFailureEnergy: 1,
    firstWindowEnergy: 1,
    firstWindowFrames: 24_000,
    lateWindowEnergy: 0,
    energy: 1,
    playToCaptureFrames: 128,
    renderQuantumSize: 128,
    workletDecoderFailure: { code: "audio.decoder-unavailable" },
  };
}

test("acceptance rejects late-only PCM in the same capture", () => {
  const playback = passingPlayback();
  playback.firstWindowEnergy = 0;
  playback.lateWindowEnergy = 1;
  const verdict = evaluateSf2AfterDecoderRejection({ decoderStillPending: true, playback });
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("first-window-pcm-silent"));
});

test("acceptance rejects an all-silent capture", () => {
  const playback = passingPlayback();
  playback.beforeFailureEnergy = 0;
  playback.firstWindowEnergy = 0;
  playback.lateWindowEnergy = 0;
  playback.energy = 0;
  const verdict = evaluateSf2AfterDecoderRejection({ decoderStillPending: true, playback });
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("baseline-pcm-silent"));
  assert.ok(verdict.failures.includes("first-window-pcm-silent"));
  assert.ok(verdict.failures.includes("capture-pcm-silent"));
});

test("acceptance rejects a missing meter reply", () => {
  const verdict = evaluateSf2AfterDecoderRejection({ decoderStillPending: true, playback: null });
  assert.equal(verdict.ok, false);
  assert.deepEqual(verdict.failures, ["missing-playback-measurement"]);
});

test("acceptance accepts audible first-window PCM only with a worklet-side capture marker", () => {
  const verdict = evaluateSf2AfterDecoderRejection({ decoderStillPending: true, playback: passingPlayback() });
  assert.deepEqual(verdict, { ok: true, failures: [] });
});
