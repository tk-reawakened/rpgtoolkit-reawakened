import assert from "node:assert/strict";
import { test } from "node:test";
import { verifySf2AfterDecoderRejection } from "./probe-csp.mjs";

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

test("decoder-rejection probe measures SF2 then verifies raw rejected-page state", async () => {
  const calls = [];
  const playback = passingPlayback();
  const evaluate = async (expression) => {
    calls.push(expression);
    return calls.length === 1 ? playback : false;
  };

  assert.equal(await verifySf2AfterDecoderRejection(evaluate, "runner.js", "worklet.js"), playback);
  assert.match(calls[0], /probeSf2WhileDecoderPending\('\/apps\/desktop\/worklet\.js'\)/);
  assert.equal(calls[1], "window.__decoderProbePending");
});

test("decoder-rejection probe rejects an absent raw page state instead of coercing it", async () => {
  const calls = [];
  const evaluate = async (expression) => {
    calls.push(expression);
    return calls.length === 1 ? passingPlayback() : undefined;
  };

  await assert.rejects(
    verifySf2AfterDecoderRejection(evaluate, "runner.js", "worklet.js"),
    /page-decoder-state-mismatch/,
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[1], "window.__decoderProbePending");
});
