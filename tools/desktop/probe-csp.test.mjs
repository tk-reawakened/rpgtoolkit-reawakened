import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateLongMeterCapture, SF2_METER_EVALUATION_TIMEOUT_MS, verifySf2AfterDecoderRejection } from "./probe-csp.mjs";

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

function rejectedPageDecoder() {
  return {
    attempts: 1,
    pending: 0,
    released: 0,
    rejected: 1,
    events: [{ id: 1, state: "rejected" }],
  };
}

test("decoder-rejection probe measures SF2 and verifies the raw rejected-page lifecycle", async () => {
  const calls = [];
  const playback = passingPlayback();
  const lifecycle = rejectedPageDecoder();
  const responses = [false, lifecycle, playback, false, lifecycle];
  const evaluateOptions = [];
  const evaluate = async (expression, options) => {
    calls.push(expression);
    evaluateOptions.push(options);
    return responses[calls.length - 1];
  };

  const result = await verifySf2AfterDecoderRejection(evaluate, "runner.js", "worklet.js", passingPlayback());
  assert.equal(result.playback, playback);
  assert.equal(result.pageDecoderPendingBeforeMeasurement, false);
  assert.equal(result.pageDecoderPending, false);
  assert.deepEqual(result.pageDecoderLifecycleBeforeMeasurement, lifecycle);
  assert.deepEqual(result.pageDecoderLifecycle, lifecycle);
  assert.equal(calls[0], "window.__decoderProbePending");
  assert.equal(calls[1], "window.__decoderProbeLifecycle");
  assert.match(calls[2], /probeSf2WhileDecoderPending/);
  assert.ok(calls[2].includes("'/apps/desktop/worklet.js'"));
  assert.equal(calls[3], "window.__decoderProbePending");
  assert.equal(calls[4], "window.__decoderProbeLifecycle");
  assert.deepEqual(evaluateOptions, [undefined, undefined, { timeoutMs: 150_000 }, undefined, undefined]);
});

test("fallback capture evaluation gets a selected finite timeout", async () => {
  const calls = [];
  const evaluate = async (expression, options) => {
    calls.push({ expression, options });
  };
  await evaluateLongMeterCapture(evaluate, "runner.js", "worklet.js", "probeGraphFallback");
  assert.deepEqual(calls, [{
    expression: "import('/apps/desktop/runner.js').then(m => m.probeGraphFallback('/apps/desktop/worklet.js'))",
    options: { timeoutMs: SF2_METER_EVALUATION_TIMEOUT_MS },
  }]);
});

test("decoder-rejection probe rejects an absent raw page state instead of coercing it", async () => {
  const calls = [];
  const responses = [false, rejectedPageDecoder(), passingPlayback(), undefined, rejectedPageDecoder()];
  const evaluate = async (expression) => {
    calls.push(expression);
    return responses[calls.length - 1];
  };

  await assert.rejects(
    verifySf2AfterDecoderRejection(evaluate, "runner.js", "worklet.js", passingPlayback()),
    /page-decoder-state-mismatch/,
  );
  assert.equal(calls.length, 5);
  assert.equal(calls[0], "window.__decoderProbePending");
  assert.equal(calls[1], "window.__decoderProbeLifecycle");
  assert.match(calls[2], /probeSf2WhileDecoderPending/);
  assert.equal(calls[3], "window.__decoderProbePending");
  assert.equal(calls[4], "window.__decoderProbeLifecycle");
});
test("decoder-rejection probe rejects numeric-looking lifecycle strings instead of coercing them", async () => {
  for (const invalid of [{ rejected: "1" }, { pending: "0" }]) {
    const lifecycle = { ...rejectedPageDecoder(), ...invalid };
    const responses = [false, lifecycle, passingPlayback(), false, lifecycle];
    const evaluate = async (expression) => {
      return responses.shift();
    };

    await assert.rejects(
      verifySf2AfterDecoderRejection(evaluate, "runner.js", "worklet.js", passingPlayback()),
      /page-decoder-state-mismatch/,
    );
  }
});

test("decoder-rejection probe rejects a still-pending decoder request after SF2 measurement", async () => {
  const calls = [];
  const lifecycle = rejectedPageDecoder();
  const responses = [false, lifecycle, passingPlayback(), true, { ...lifecycle, pending: 1 }];
  const evaluate = async (expression) => {
    calls.push(expression);
    return responses[calls.length - 1];
  };

  await assert.rejects(
    verifySf2AfterDecoderRejection(evaluate, "runner.js", "worklet.js", passingPlayback()),
    /page-decoder-state-mismatch/,
  );
  assert.equal(calls.length, 5);
});

test("decoder-rejection probe requires captured evidence of a rejected page request", async () => {
  const calls = [];
  const lifecycle = { ...rejectedPageDecoder(), rejected: 0, events: [{ id: 1, state: "pending" }] };
  const responses = [false, lifecycle, passingPlayback(), false, lifecycle];
  const evaluate = async (expression) => {
    calls.push(expression);
    return responses[calls.length - 1];
  };

  await assert.rejects(
    verifySf2AfterDecoderRejection(evaluate, "runner.js", "worklet.js", passingPlayback()),
    /SF2 production PCM failed after the page decoder was rejected/,
  );
  assert.equal(calls.length, 5);
});

