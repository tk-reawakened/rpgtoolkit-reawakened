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
    capturePlayVoice: 2,
    captureStartFrame: 1000,
    captureEndFrame: 133_300,
    playToCaptureFrames: 0,
    playVoice: 2,
    firstNonzero: { frame: 1005, voice: 2 },
    voiceIsolated: true,
    renderQuantumSize: 128,
    workletDecoderFailure: { code: "audio.decoder-unavailable" },
  };
}

const pending = (playback, pageDecoderPending = true) => evaluateSf2Playback({
  pageDecoderPending,
  expectedPageDecoderPending: true,
  playback,
});

test("pending-decoder acceptance rejects missing or false page pending state", () => {
  assert.ok(pending(passingPlayback(), false).failures.includes("page-decoder-state-mismatch"));
  assert.ok(evaluateSf2Playback({ expectedPageDecoderPending: true, playback: passingPlayback() })
    .failures.includes("page-decoder-state-mismatch"));
});

test("rejected page decoder is explicitly accepted only in the rejection phase", () => {
  const verdict = evaluateSf2Playback({ pageDecoderPending: false, expectedPageDecoderPending: false, playback: passingPlayback() });
  assert.deepEqual(verdict, { ok: true, failures: [] });
});

test("acceptance rejects a meter first-window miss despite prompt output onset", () => {
  const playback = passingPlayback();
  playback.firstWindowEnergy = 0;
  playback.lateWindowEnergy = 1;
  playback.energy = 1;
  const verdict = pending(playback);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("first-window-pcm-silent"));
});

test("acceptance rejects late onset even when first-window and full-capture energy are positive", () => {
  const playback = passingPlayback();
  playback.lateWindowEnergy = 1;
  playback.energy = 2;
  playback.firstNonzero = { frame: 2000, voice: 2 };
  const verdict = pending(playback);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("sf2-pcm-onset-missing-or-late"));
});

test("acceptance rejects an onset outside the exact capture interval", () => {
  const playback = passingPlayback();
  playback.firstNonzero = { frame: 999, voice: 2 };
  const verdict = pending(playback);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("sf2-pcm-onset-missing-or-late"));
});

test("acceptance rejects a capture that starts after play even if it has early-looking PCM", () => {
  const playback = passingPlayback();
  playback.captureStartFrame = 1128;
  playback.playToCaptureFrames = 128;
  const verdict = pending(playback);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("capture-does-not-start-at-worklet-play-marker"));
});

test("acceptance rejects all-silent output", () => {
  const playback = passingPlayback();
  playback.beforeFailureEnergy = 0;
  playback.firstWindowEnergy = 0;
  playback.lateWindowEnergy = 0;
  playback.energy = 0;
  playback.firstNonzero = null;
  const verdict = pending(playback);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("baseline-pcm-silent"));
  assert.ok(verdict.failures.includes("first-window-pcm-silent"));
  assert.ok(verdict.failures.includes("capture-pcm-silent"));
  assert.ok(verdict.failures.includes("sf2-pcm-onset-missing-or-late"));
});

test("acceptance rejects a missing meter reply", () => {
  const verdict = pending(null);
  assert.equal(verdict.ok, false);
  assert.deepEqual(verdict.failures, ["missing-playback-measurement"]);
});

test("acceptance rejects a missing or out-of-order worklet play acknowledgement", () => {
  const playback = passingPlayback();
  playback.meterArmedFrame = null;
  const verdict = pending(playback);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("worklet-play-ack-missing-or-misordered"));
});

test("acceptance rejects PCM from a non-isolated or different voice", () => {
  const playback = passingPlayback();
  playback.voiceIsolated = false;
  playback.firstNonzero.voice = 1;
  const verdict = pending(playback);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.failures.includes("sf2-voice-not-isolated"));
});

test("acceptance accepts prompt isolated SF2 PCM in a capture starting at play", () => {
  assert.deepEqual(pending(passingPlayback()), { ok: true, failures: [] });
});
