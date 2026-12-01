import { deepEqual, equal, match, rejects, throws } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertMobilePageDecoderUses, assertMobileWorkletDecoderUses, classifyCueCapture, classifyRawWasmResponse, hasAlignedRenderedCapture, installMobileWasmProvenance, isRawWasmControlResponse, isRawWasmResponse, requireNoUnexpectedRawWasmResponses, requireUnknownWasmControlRejected, runAndroidAudioCapture, selectExactCue, selectShippedWorkletLoads, summarizeWorkletQuantumOutput, verifyInstrumentedWorklet, verifyMobileApkFixture, verifyMobileApkPair } from "../native-audio-proof.mjs";
import { mobileWorkletProofPrefix, observeWorkletAudio } from "../worklet-proof-observer.mjs";

const BANK = "a".repeat(64);
const MIDI = "b".repeat(64);
const ASSET = "media/test.mid";
const expected = { expectedBankSha256: BANK, expectedMidiSha256: MIDI, expectedMidiAsset: ASSET };

const records = ({ bankSha = BANK, bankBytesSha256 = bankSha, midiSha256 = MIDI, readyAfterLoad = true, processorId = 1, nodeIdentity = "context-a:node-1", applied = true, includeAcknowledgement = true } = {}) => {
  const playOrder = readyAfterLoad ? 5 : 2.5;
  const events = [
    { processorId, nodeIdentity, seq: 1, direction: "out", kind: "setBank", bankSha, bankBytesSha256, bankId: "fixture", atEpochMs: 10 },
    { processorId, nodeIdentity, seq: 2, direction: "in", kind: "bank.accepted", requestOrder: 1, bankId: "fixture", applied, atEpochMs: 15 },
    { processorId, nodeIdentity, seq: 3, direction: "out", kind: "load", asset: ASSET, midiSha256, voice: 1, track: "music", atEpochMs: 20 },
    { processorId, nodeIdentity, seq: 4, direction: "in", kind: "ready", voice: 1, activeBankOrder: 1, atEpochMs: 30 },
    { processorId, nodeIdentity, seq: playOrder, direction: "out", kind: "play", voice: 1, cue: 3, loop: true, activeBankOrder: 1, atEpochMs: 40 },
  ];
  if (includeAcknowledgement) events.push({ processorId, nodeIdentity, seq: 6, direction: "in", kind: "play.acknowledged", requestOrder: playOrder, voice: 1, activeBankOrder: 1, atEpochMs: 45 });
  return events;
};

test("selects the exact fixture cue under the expected SF3 bank", () => {
  deepEqual(selectExactCue(records(), expected), {
    processorId: 1,
    nodeIdentity: "context-a:node-1",
    midiAsset: ASSET,
    midiSha256: MIDI,
    voice: 1,
    track: "music",
    loop: true,
    bankId: "fixture",
    bankSha256: BANK,
    bankBytesSha256: BANK,
    bankRequestOrder: 1,
    bankAcceptedOrder: 2,
    midiLoadOrder: 3,
    workletReadyOrder: 4,
    playOrder: 5,
    playedAtEpochMs: 40,
    playAcknowledgementOrder: 6,
    acknowledgedAtEpochMs: 45,
  });
});

test("rejects a cue sent while a different bank is active", () => {
  throws(() => selectExactCue(records({ bankSha: "c".repeat(64) }), expected), /did not send the exact fixture MIDI cue/);
});

test("rejects a sender's claimed digest when received bank bytes differ", () => {
  throws(() => selectExactCue(records({ bankBytesSha256: "c".repeat(64) }), expected), /did not send the exact fixture MIDI cue/);
});

test("rejects a bank acknowledgement that left the previous bank installed", () => {
  throws(() => selectExactCue(records({ applied: false }), expected), /did not send the exact fixture MIDI cue/);
});

test("rejects readiness against a superseding bank and play after a bank swap", () => {
  const exact = records();
  const superseding = { ...exact[0], seq: 4.5, bankId: "sf2", bankSha: "c".repeat(64), bankBytesSha256: "c".repeat(64) };
  throws(() => selectExactCue([...exact, superseding], expected), /did not send the exact fixture MIDI cue/);
  const wrongReady = exact.map((event) => event.kind === "ready" ? { ...event, activeBankOrder: null } : event);
  throws(() => selectExactCue(wrongReady, expected), /did not send the exact fixture MIDI cue/);
});

test("rejects a cue whose MIDI bytes are not the fixture", () => {
  throws(() => selectExactCue(records({ midiSha256: "d".repeat(64) }), expected), /did not send the exact fixture MIDI cue/);
});

test("requires the worklet to report the voice ready before the play is released", () => {
  throws(() => selectExactCue(records({ readyAfterLoad: false }), expected), /did not send the exact fixture MIDI cue/);
});
test("requires an observed worklet acknowledgement for the selected cue play", () => {
  throws(() => selectExactCue(records({ includeAcknowledgement: false }), expected), /did not send the exact fixture MIDI cue/);
});


test("does not borrow another processor's matching load", () => {
  const mixed = [
    ...records({ processorId: 1, nodeIdentity: "context-a:node-1" }).slice(0, 2),
    ...records({ processorId: 2, nodeIdentity: "context-a:node-2" }).slice(2),
  ];
  throws(() => selectExactCue(mixed, expected), /did not send the exact fixture MIDI cue/);
});

test("selects a cue by shared node identity when worklet-local processor IDs reset across contexts", () => {
  const selectedIdentity = "context-b:node-1";
  const validCue = records({ processorId: 1, nodeIdentity: selectedIdentity });
  const staleContextCue = records({ processorId: 1, nodeIdentity: "context-a:node-1" })
    .map((record) => ({ ...record, bankSha: "c".repeat(64), bankBytesSha256: "c".repeat(64) }));
  const selected = selectExactCue([...staleContextCue, ...validCue], expected);
  equal(selected.processorId, 1);
  equal(selected.nodeIdentity, selectedIdentity);
});

test("selects only worklet module loads from the acknowledged node's AudioContext", () => {
  const loads = [
    { contextId: 1, url: "/apps/mobile/audio-worklet.js", error: null },
    { contextId: 2, url: "/apps/mobile/audio-worklet.js", error: null },
    { contextId: 3, url: "https://localhost/apps/mobile/audio-worklet.js", error: null },
    { contextId: 2, url: "/apps/browser/audio-worklet.js", error: null },
  ];
  deepEqual(selectShippedWorkletLoads(loads, 2), [loads[1]]);
  deepEqual(selectShippedWorkletLoads(loads, 4), []);
});

test("maps complete worklet frame intervals into the exact native window and rejects boundary-crossing frames", () => {
  const capture = { windowGeneration: 7, startedAtEpochMs: 1_000, durationMs: 1_000, sampleRate: 48_000, frames: 48_000 };
  const quanta = Array.from({ length: 375 }, (_, index) => ({
    seq: index + 1,
    currentFrame: index * 128,
    sampleRate: 48_000,
    clockEpochMs: 1_001 + index * 128 / 48,
    nodeIdentity: "ctx-a:node-1",
    captureGeneration: 7,
    peak: index === 12 ? 0.25 : 0,
    frames: 128,
    channels: 2,
  }));
  const straddling = { ...quanta[0], seq: 0, currentFrame: -128, clockEpochMs: 999 };
  const summary = summarizeWorkletQuantumOutput([straddling, ...quanta], "ctx-a:node-1", capture, 0);
  equal(summary.valid, true);
  equal(summary.windowGeneration, 7);
  equal(summary.quantumCount, 359);
  equal(summary.frames, 45_952);
  equal(summary.expectedFrames, 48_000);
  equal(summary.frameCoverage, 45_952 / 48_000);
  equal(summary.partialBoundaryQuantumCount, 2);
  equal(Math.abs(summary.frameClockDriftRatio - 1) < 0.01, true);
  equal(summary.frameSequenceGapCount, 0);
  equal(summary.frameClockDiscontinuityCount, 0);
  equal(summary.peak, 0.25);
  equal(summary.nonzeroQuanta, 1);
  equal(summarizeWorkletQuantumOutput([], "ctx-a:node-1", capture, 0).valid, false);
  equal(summarizeWorkletQuantumOutput(quanta, "ctx-a:node-1", capture).reason,
    "worklet quantum overwrite count is missing or malformed");
  equal(summarizeWorkletQuantumOutput(quanta, "ctx-a:node-1", capture, 1).reason, "worklet quantum ring overflowed");
  equal(summarizeWorkletQuantumOutput(quanta.map((quantum) => ({ ...quantum, captureGeneration: 8 })),
    "ctx-a:node-1", capture, 0).valid, false);
  equal(summarizeWorkletQuantumOutput(quanta.map((quantum) => ({ ...quantum, nodeIdentity: "ctx-b:node-1" })),
    "ctx-a:node-1", capture, 0).reason, "capture generation appeared on a different worklet/context");
  equal(summarizeWorkletQuantumOutput(quanta.slice(0, 350), "ctx-a:node-1", capture, 0).reason,
    "selected-worklet frame coverage does not match native capture duration");
  const unknownClock = quanta.map(({ currentFrame, ...quantum }) => quantum);
  equal(summarizeWorkletQuantumOutput(unknownClock, "ctx-a:node-1", capture, 0).reason,
    "selected worklet frame clock data is missing or malformed");
  const clockJump = quanta.map((quantum, index) => index === 100 ? { ...quantum, clockEpochMs: quantum.clockEpochMs + 100 } : quantum);
  const clockJumpSummary = summarizeWorkletQuantumOutput(clockJump, "ctx-a:node-1", capture, 0);
  equal(clockJumpSummary.reason, "selected worklet clock has discontinuities");
  equal(clockJumpSummary.frameClockDiscontinuityCount > 0, true);
});
test("maps 44.1 kHz worklet frames using the worklet rate rather than native recorder rate", () => {
  const capture = { windowGeneration: 9, startedAtEpochMs: 1_000, durationMs: 1_000, sampleRate: 48_000, frames: 48_000 };
  const quanta = Array.from({ length: 345 }, (_, index) => ({
    seq: index + 1,
    currentFrame: index * 128,
    sampleRate: 44_100,
    clockEpochMs: 1_000 + index * 128 / 44.1,
    nodeIdentity: "ctx-a:node-1",
    captureGeneration: 9,
    peak: 0.1,
    frames: 128,
    channels: 2,
  }));
  const summary = summarizeWorkletQuantumOutput(quanta, "ctx-a:node-1", capture, 0);
  equal(summary.valid, true);
  equal(summary.workletSampleRate, 44_100);
  equal(summary.expectedFrames, 44_100);
  equal(summary.frames, 42_240);
  equal(summary.partialBoundaryQuantumCount, 2);
  equal(summary.frameClockGuardMs, 20);
  equal(Math.abs(summary.frameClockDriftRatio - 1) < 1e-12, true);
});
test("accepts only worklet output and muted route bound to the selected native generation", () => {
  const capture = { windowGeneration: 4, nonzeroSamples: 200, frames: 48_128 };
  const entry = { attempt: 1, windowGeneration: 4, capture,
    rendered: { cueNodeIdentity: "ctx:node", connectionGeneration: 9 } };
  const worklet = {
    attempt: 1,
    windowGeneration: 4,
    valid: true,
    nodeIdentity: "ctx:node",
    peak: 0.01,
    nonzeroQuanta: 2,
    frames: 48_128,
    expectedFrames: 48_000,
  };
  const nativeAudio = {
    capture,
    positiveWindows: [entry],
    selectedPositiveWindow: entry,
    cuePlayAcknowledgement: { nodeIdentity: "ctx:node" },
    workletOutputWindows: [worklet],
    mutedOutputRoute: { nodeIdentity: "ctx:node", connectedToDestination: true, connectionGeneration: 9 },
  };
  equal(hasAlignedRenderedCapture(nativeAudio), true);
  equal(hasAlignedRenderedCapture({ ...nativeAudio, workletOutputWindows: [] }), false);
  equal(hasAlignedRenderedCapture({ ...nativeAudio, workletOutputWindows: [{ ...worklet, nodeIdentity: "other:node" }] }), false);
  equal(hasAlignedRenderedCapture({ ...nativeAudio, workletOutputWindows: [{ ...worklet, windowGeneration: 5 }] }), false);
  const reconnectAttempt = {
    attempt: 2,
    windowGeneration: 5,
    capture: { windowGeneration: 5, nonzeroSamples: 200, frames: 48_128 },
    rendered: { cueNodeIdentity: "ctx:node", connectionGeneration: 10 },
  };
  const reconnectWorklet = { ...worklet, attempt: 2, windowGeneration: 5 };
  const afterReconnect = {
    ...nativeAudio,
    capture: reconnectAttempt.capture,
    positiveWindows: [entry, reconnectAttempt],
    selectedPositiveWindow: reconnectAttempt,
    workletOutputWindows: [worklet, reconnectWorklet],
  };
  equal(hasAlignedRenderedCapture(afterReconnect), false);
  equal(hasAlignedRenderedCapture({
    ...afterReconnect,
    mutedOutputRoute: { nodeIdentity: "ctx:node", connectedToDestination: true, connectionGeneration: 10 },
  }), true);
});

const window = (overrides = {}) => ({
  frames: 48_128,
  nonzeroSamples: 3_934,
  peakNormalized: 0.01416015625,
  rmsNormalized: 0.0020203011024942205,
  ...overrides,
});

test("accepts a quiet but non-silent cue against an exactly silent muted window", () => {
  deepEqual(classifyCueCapture({ positive: window(), muted: window({ nonzeroSamples: 0, peakNormalized: 0, rmsNormalized: 0 }) }), { ok: true });
});

test("rejects a silent positive window even when the muted window is silent", () => {
  const verdict = classifyCueCapture({ positive: window({ nonzeroSamples: 0, peakNormalized: 0, rmsNormalized: 0 }), muted: window({ nonzeroSamples: 0, peakNormalized: 0, rmsNormalized: 0 }) });
  deepEqual(verdict.ok, false);
  throws(() => { if (!verdict.ok) throw new Error(verdict.reason); }, /positive window silent/);
});

test("rejects a positive peak below one 16-bit step", () => {
  const verdict = classifyCueCapture({ positive: window({ peakNormalized: 1 / 65536 }), muted: window({ nonzeroSamples: 0, peakNormalized: 0, rmsNormalized: 0 }) });
  throws(() => { if (!verdict.ok) throw new Error(verdict.reason); }, /below one 16-bit step/);
});

test("rejects a muted window that still carries audio", () => {
  const verdict = classifyCueCapture({ positive: window(), muted: window({ nonzeroSamples: 2 }) });
  throws(() => { if (!verdict.ok) throw new Error(verdict.reason); }, /muted window not silent/);
});

test("rejects a window shorter than one second of frames", () => {
  const verdict = classifyCueCapture({ positive: window({ frames: 12_000 }), muted: window({ nonzeroSamples: 0, peakNormalized: 0, rmsNormalized: 0 }) });
  throws(() => { if (!verdict.ok) throw new Error(verdict.reason); }, /positive window too short/);
});

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const prefix = mobileWorkletProofPrefix();
const production = Buffer.from("registerProcessor('tkr-pcm-processor', class extends AudioWorkletProcessor { process(){return true;} });\n");
const instrumented = Buffer.concat([prefix, production]);
const manifestFor = () => ({
  schema: 1,
  artifact: "instrumented-test-only",
  member: "assets/public/apps/mobile/audio-worklet.js",
  prefixBytes: prefix.length,
  unmodifiedSha256: sha(production),
  recoveredSha256: sha(production),
  instrumentedSha256: sha(instrumented),
});

test("accepts a proof-only prefix that strips back to the production worklet", () => {
  const verdict = verifyInstrumentedWorklet(instrumented, manifestFor());
  deepEqual(verdict.ok, true);
  deepEqual(verdict.recoveredSha256, sha(production));
});

test("rejects packaged bytes that are not the recorded instrumented artifact", () => {
  const verdict = verifyInstrumentedWorklet(Buffer.concat([prefix, production, Buffer.from("//x")]), manifestFor());
  deepEqual(verdict.ok, false);
  throws(() => { if (!verdict.ok) throw new Error(verdict.reason); }, /not the recorded instrumented artifact/);
});

test("rejects a prefix that does not strip back to the exact production worklet", () => {
  const manifest = { ...manifestFor(), unmodifiedSha256: sha(Buffer.from("other")) };
  const verdict = verifyInstrumentedWorklet(instrumented, manifest);
  throws(() => { if (!verdict.ok) throw new Error(verdict.reason); }, /did not recover the production worklet/);
});

test("rejects an unusable prefix length", () => {
  const verdict = verifyInstrumentedWorklet(instrumented, { ...manifestFor(), prefixBytes: instrumented.length });
  throws(() => { if (!verdict.ok) throw new Error(verdict.reason); }, /prefix is unusable/);
});

test("rejects a forged observer prefix even when the supplied digests match", () => {
  const changed = Buffer.from(instrumented);
  changed[0] ^= 1;
  const verdict = verifyInstrumentedWorklet(changed, { ...manifestFor(), instrumentedSha256: sha(changed) });
  match(verdict.reason, /does not start with the checked-in provenance probe/);
});


test("worklet observer reports each node's shared identity on that node's port", () => {
  const registrations = new Map();
  const sandbox = {
    currentFrame: 0,
    sampleRate: 48_000,
    registerProcessor(name, Processor) {
      registrations.set(name, Processor);
    },
  };
  runInNewContext(`(${observeWorkletAudio.toString()})()`, sandbox);
  class NativeProcessor {
    constructor() {
      this.sink = { currentBank: null, currentBankBytes: null };
      this.port = {
        sent: [],
        onmessage() {},
        postMessage(message) {
          this.sent.push(message);
        },
      };
    }
    process() {
      return true;
    }
  }
  sandbox.registerProcessor("tkr-pcm-processor", NativeProcessor);
  const Processor = registrations.get("tkr-pcm-processor");
  const first = new Processor();
  const second = new Processor();
  first.port.onmessage({ data: { kind: "tkr.proof.node-identity", nodeIdentity: "context-a:node-1" } });
  second.port.onmessage({ data: { kind: "tkr.proof.node-identity", nodeIdentity: "context-b:node-1" } });
  first.port.onmessage({ data: { kind: "tkr.proof.capture-window", generation: 7, active: true } });
  sandbox.currentFrame = 128;
  first.process([], [[Float32Array.of(0.25, -0.5)]], {});
  sandbox.currentFrame = 130;
  second.process([], [[Float32Array.of(0, 0)]], {});
  first.port.onmessage({ data: { kind: "tkr.proof.capture-window", generation: 7, active: false } });
  first.port.postMessage({ kind: "ready", voice: 1 });
  second.port.postMessage({ kind: "ready", voice: 2 });
  sandbox.registerProcessor("tkr-wasm-source-probe", NativeProcessor);
  const probe = new (registrations.get("tkr-wasm-source-probe"))();
  probe.port.onmessage({ data: "audio-events" });
  const events = probe.port.sent.find((message) => message.kind === "audio-events").events;
  const audioMessage = probe.port.sent.find((message) => message.kind === "audio-events");
  equal(audioMessage.audioQuanta.length, 2);
  deepEqual(JSON.parse(JSON.stringify(audioMessage.audioQuanta.map(({ nodeIdentity, peak, frames, channels, captureGeneration, currentFrame, sampleRate }) => ({
    nodeIdentity, peak, frames, channels, captureGeneration, currentFrame, sampleRate,
  })))), [
    { nodeIdentity: "context-a:node-1", peak: 0.5, frames: 2, channels: 1, captureGeneration: 7, currentFrame: 128, sampleRate: 48_000 },
    { nodeIdentity: "context-b:node-1", peak: 0, frames: 2, channels: 1, captureGeneration: null, currentFrame: 130, sampleRate: 48_000 },
  ]);
  const capturedQuantum = audioMessage.audioCaptureWindows["7"].audioQuanta[0];
  deepEqual(JSON.parse(JSON.stringify(audioMessage.audioCaptureWindows["7"])), {
    audioQuanta: [{
      seq: 1,
      atEpochMs: capturedQuantum.atEpochMs,
      currentFrame: 128,
      sampleRate: 48_000,
      clockEpochMs: capturedQuantum.clockEpochMs,
      nodeIdentity: "context-a:node-1",
      captureGeneration: 7,
      peak: 0.5,
      frames: 2,
      channels: 1,
    }],
    overwriteCount: 0,
  });
  first.port.onmessage({ data: { kind: "tkr.proof.capture-evidence" } });
  const captureEvidence = first.port.sent.find((message) => message.kind === "tkr.proof.capture-evidence");
  equal(captureEvidence.nodeIdentity, "context-a:node-1");
  deepEqual(JSON.parse(JSON.stringify(captureEvidence.audioCaptureWindows["7"])),
    JSON.parse(JSON.stringify(audioMessage.audioCaptureWindows["7"])));
  equal(first.port.sent[0].kind, "tkr.proof.node-identity-ack");
  equal(first.port.sent[0].nodeIdentity, "context-a:node-1");
  equal(first.port.sent[1].kind, "tkr.proof.capture-window-ack");
  equal(first.port.sent[1].generation, 7);
  equal(first.port.sent[1].currentFrame, 0);
  equal(first.port.sent[1].sampleRate, 48_000);
  equal(Number.isFinite(first.port.sent[1].clockEpochMs), true);
  equal(first.port.sent[2].kind, "tkr.proof.capture-window-ack");
  equal(first.port.sent[2].active, false);
  equal(second.port.sent[0].kind, "tkr.proof.node-identity-ack");
  equal(second.port.sent[0].nodeIdentity, "context-b:node-1");
  const readyEvents = events.filter((event) => event.kind === "ready");
  equal(readyEvents.length, 2);
  equal(readyEvents[0].nodeIdentity, "context-a:node-1");
  equal(readyEvents[0].voice, 1);
  equal(readyEvents[1].nodeIdentity, "context-b:node-1");
  equal(readyEvents[1].voice, 2);
});
test("requires the pinned worklet decoder and refuses unidentifiable or foreign Wasm", () => {
  const approved = readFileSync(new URL("../../../packages/runner-web/test/approved-decoder-wasm.sha256", import.meta.url), "utf8").trim();
  const use = { source: "https://localhost/apps/mobile/audio-worklet.js", sha256: approved, unknownBytes: false };
  deepEqual(assertMobileWorkletDecoderUses([use]), [use]);
  throws(() => assertMobileWorkletDecoderUses([{ ...use, unknownBytes: true, sha256: null }]), /does not match the approved decoder/);
  throws(() => assertMobileWorkletDecoderUses([{ ...use, sha256: "f".repeat(64) }]), /does not match the approved decoder/);
  throws(() => assertMobileWorkletDecoderUses([{ ...use, negativeControl: true }]), /did not instantiate Wasm/);
});
test("routes unknown page and worklet controls through their runtime validators", () => {
  const pageUnknown = { source: "https://localhost/apps/browser/decode-worker.js", sha256: null, unknownBytes: true, negativeControl: true };
  const workletUnknown = { source: "https://localhost/apps/mobile/audio-worklet.js", sha256: null, unknownBytes: true, negativeControl: true };
  const pageResult = requireUnknownWasmControlRejected("page", [pageUnknown], assertMobilePageDecoderUses);
  const workletResult = requireUnknownWasmControlRejected("worklet", [workletUnknown], assertMobileWorkletDecoderUses);
  deepEqual(pageResult[0].rejected, true);
  match(pageResult[0].rejection, /mobile page Wasm provenance does not match the approved decoder/);
  deepEqual(workletResult[0].rejected, true);
  match(workletResult[0].rejection, /mobile AudioWorklet Wasm provenance does not match the approved decoder/);
  throws(() => requireUnknownWasmControlRejected("page", [{ ...pageUnknown, unknownBytes: false }], assertMobilePageDecoderUses),
    /was not observed exactly once/);
});

test("only the exact raw-Wasm control URL is exempt from the runtime download verdict", () => {
  const controlUrl = "https://localhost/apps/mobile/raw-wasm-control.wasm?run=proof";
  const unexpectedUrl = "https://localhost/apps/mobile/raw-wasm-control.wasm?run=unexpected";
  const wasm = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
  deepEqual(classifyRawWasmResponse(controlUrl, controlUrl, "application/wasm", wasm), "control");
  const classification = classifyRawWasmResponse(unexpectedUrl, controlUrl, "application/wasm", wasm);
  deepEqual(classification, "unexpected");
  deepEqual(isRawWasmControlResponse(unexpectedUrl, controlUrl), false);
  throws(() => requireNoUnexpectedRawWasmResponses([unexpectedUrl]), /runtime Wasm download response detected/);
});

test("detects raw Wasm responses by magic or MIME without treating bundled JS as a download", () => {
  deepEqual(isRawWasmResponse("application/octet-stream", Uint8Array.of(0, 0x61, 0x73, 0x6d, 1)), true);
  deepEqual(isRawWasmResponse("Application/Wasm; charset=binary", new Uint8Array()), true);
  deepEqual(isRawWasmResponse("text/javascript", Buffer.from("const bundled = 'AGFzbQ';")), false);
});
test("verifies the actual APK public package path and rejects mismatched packaged metadata", () => {
  const root = mkdtempSync(join(tmpdir(), "mobile-apk-fixture-"));
  const packageFile = "demo.tpk";
  const packageBytes = Buffer.from("fixture package bytes");
  const fixture = {
    package: {
      file: packageFile,
      sha256: sha(packageBytes),
      gameId: "fixture-game",
    },
  };
  const writeApk = (apkPath, gameId) => {
    const memberDirectory = join(root, "assets", "public", "public");
    mkdirSync(memberDirectory, { recursive: true });
    writeFileSync(join(memberDirectory, packageFile), packageBytes);
    writeFileSync(join(memberDirectory, `${packageFile}.json`), JSON.stringify({
      file: packageFile,
      sha256: sha(packageBytes),
      size: packageBytes.length,
      gameId,
    }));
    execFileSync("zip", ["-qr", apkPath, "assets"], { cwd: root });
  };
  try {
    const validApk = join(root, "valid.apk");
    writeApk(validApk, "fixture-game");
    deepEqual(verifyMobileApkFixture(validApk, fixture), {
      packageMember: "assets/public/public/demo.tpk",
      descriptorMember: "assets/public/public/demo.tpk.json",
      packageSha256: sha(packageBytes),
      packageSize: packageBytes.length,
      gameId: "fixture-game",
    });
    const mismatchedApk = join(root, "mismatched.apk");
    writeApk(mismatchedApk, "other-game");
    throws(() => verifyMobileApkFixture(mismatchedApk, fixture), /does not match independent metadata/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("allows only the exact proof-only raw-Wasm asset in the instrumented APK pair", () => {
  const root = mkdtempSync(join(tmpdir(), "mobile-apk-pair-"));
  const packageFile = "demo.tpk";
  const packageBytes = Buffer.from("fixture package bytes");
  const fixture = {
    package: {
      file: packageFile,
      sha256: sha(packageBytes),
      gameId: "fixture-game",
    },
  };
  const controlBytes = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
  const writeApk = (apkPath, { instrumented: isInstrumented, control = controlBytes, includeControl = isInstrumented }) => {
    const source = join(root, isInstrumented ? "proof" : "baseline");
    const mobileAssets = join(source, "assets", "public", "apps", "mobile");
    const fixtureAssets = join(source, "assets", "public", "public");
    mkdirSync(mobileAssets, { recursive: true });
    mkdirSync(fixtureAssets, { recursive: true });
    writeFileSync(join(mobileAssets, "audio-worklet.js"), isInstrumented ? Buffer.concat([prefix, production]) : production);
    if (isInstrumented) writeFileSync(join(mobileAssets, "audio-worklet.provenance.json"), JSON.stringify(manifestFor()));
    if (includeControl) writeFileSync(join(mobileAssets, "raw-wasm-control.wasm"), control);
    writeFileSync(join(fixtureAssets, packageFile), packageBytes);
    writeFileSync(join(fixtureAssets, `${packageFile}.json`), JSON.stringify({
      file: packageFile,
      sha256: sha(packageBytes),
      size: packageBytes.length,
      gameId: fixture.package.gameId,
    }));
    execFileSync("zip", ["-qr", apkPath, "assets"], { cwd: source });
  };
  try {
    const baselineApk = join(root, "baseline.apk");
    const proofApk = join(root, "proof.apk");
    writeApk(baselineApk, { instrumented: false });
    writeApk(proofApk, { instrumented: true });
    const result = verifyMobileApkPair(proofApk, baselineApk, fixture);
    deepEqual(result.rawWasmControlSha256, sha(controlBytes));

    const invalidControlApk = join(root, "invalid-control.apk");
    writeApk(invalidControlApk, { instrumented: true, control: Buffer.from("not wasm") });
    throws(() => verifyMobileApkPair(invalidControlApk, baselineApk, fixture), /raw-Wasm control asset has unexpected bytes/);

    const contaminatedBaselineApk = join(root, "contaminated-baseline.apk");
    writeApk(contaminatedBaselineApk, { instrumented: false, includeControl: true });
    throws(() => verifyMobileApkPair(proofApk, contaminatedBaselineApk, fixture), /proof-only raw-Wasm control/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
const createIsolatedMobileBuildRoot = (repoRoot, root) => {
  const linkDirectory = (relative) => {
    const target = join(root, relative);
    mkdirSync(dirname(target), { recursive: true });
    symlinkSync(join(repoRoot, relative), target, process.platform === "win32" ? "junction" : "dir");
  };
  for (const relative of [
    "node_modules",
    "media",
    "packages/runner-mobile/app",
    "packages/runner-web",
    "packages/synth",
    "stock",
  ]) linkDirectory(relative);
  for (const relative of [
    "tools/build-outputs.mjs",
    "tools/decoder-wasm-guard.mjs",
    "tools/mobile/build.mjs",
    "tools/mobile/worklet-proof-observer.mjs",
  ]) {
    const target = join(root, relative);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(repoRoot, relative), target);
  }
  return join(root, "tools", "mobile", "build.mjs");
};

const runIsolatedMobileBuild = (root, buildScript, proofPackage, instrumented) => {
  const env = { ...process.env, MOBILE_PROOF_PACKAGE: proofPackage };
  if (instrumented) env.MOBILE_PROVENANCE_INSTRUMENT = "1";
  else delete env.MOBILE_PROVENANCE_INSTRUMENT;
  execFileSync(process.execPath, [buildScript], { cwd: root, env, stdio: "pipe" });
};

test("ordinary mobile build removes raw-Wasm proof files from an isolated reused dist directory", () => {
  const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
  const isolatedRoot = mkdtempSync(join(tmpdir(), "mobile-build-proof-cleanup-"));
  const buildScript = createIsolatedMobileBuildRoot(repoRoot, isolatedRoot);
  const fixtureDirectory = mkdtempSync(join(tmpdir(), "mobile-build-proof-package-"));
  const proofPackage = join(fixtureDirectory, "demo.tpk");
  const appDist = join(isolatedRoot, "packages", "runner-mobile", "dist", "apps", "mobile");
  const rawWasm = join(appDist, "raw-wasm-control.wasm");
  const manifest = join(appDist, "audio-worklet.provenance.json");
  writeFileSync(proofPackage, Buffer.from("small proof build fixture"));
  writeFileSync(`${proofPackage}.json`, JSON.stringify({ file: "demo.tpk" }));
  try {
    runIsolatedMobileBuild(isolatedRoot, buildScript, proofPackage, true);
    deepEqual(readFileSync(rawWasm), Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
    match(readFileSync(manifest, "utf8"), /"artifact": "instrumented-test-only"/);
    runIsolatedMobileBuild(isolatedRoot, buildScript, proofPackage, false);
    deepEqual(existsSync(rawWasm), false);
    deepEqual(existsSync(manifest), false);
  } finally {
    rmSync(isolatedRoot, { recursive: true, force: true });
    rmSync(fixtureDirectory, { recursive: true, force: true });
  }
  deepEqual(existsSync(isolatedRoot), false, "the temporary build root is removed after success");
});

test("a failed proof mobile build leaves workspace outputs untouched and cleans its isolated outputs", () => {
  const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
  const isolatedRoot = mkdtempSync(join(tmpdir(), "mobile-build-proof-failure-"));
  const buildScript = createIsolatedMobileBuildRoot(repoRoot, isolatedRoot);
  const missingPackage = join(isolatedRoot, "missing-demo.tpk");
  const appDist = join(isolatedRoot, "packages", "runner-mobile", "dist", "apps", "mobile");
  const rawWasm = join(appDist, "raw-wasm-control.wasm");
  const manifest = join(appDist, "audio-worklet.provenance.json");
  let failure;
  try {
    try {
      runIsolatedMobileBuild(isolatedRoot, buildScript, missingPackage, true);
    } catch (error) {
      failure = error;
    }
    if (failure === undefined) throw new Error("the proof build should fail when its package fixture is missing");
    match(String(failure.stderr), /demo\.tpk and its descriptor must be built first/);
    deepEqual(existsSync(rawWasm), true, "the failure occurs after the proof-only output was created");
    match(readFileSync(manifest, "utf8"), /"artifact": "instrumented-test-only"/);
  } finally {
    rmSync(isolatedRoot, { recursive: true, force: true });
  }
  deepEqual(existsSync(isolatedRoot), false, "the temporary build root is removed after failure");
});
async function runFakeAndroidAudioCapture({ positiveWindows, lateMarkPolls = 0, outputTapProcessorIds = [1], disconnectDuringMutedControl = false }) {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const scenarios = [
    ...positiveWindows,
    { nonzeroSamples: 0, pagePeak: 0, preWindowPeak: 0 },
  ];
  const report = {
    status: "recording",
    windowGeneration: 0,
    samples: 0,
    nonzeroSamples: 0,
    durationMs: 0,
    startedAtEpochMs: Date.now(),
    targetPackage: "com.tkreawakened.player",
    targetUid: 42,
    targetSdkVersion: 36,
  };
  let reportReads = 0;
  let markCount = 0;
  let pendingMark = null;
  let currentScenario = null;
  const proofPortListeners = new Set();
  const proofPort = {
    addEventListener(_type, listener) { proofPortListeners.add(listener); },
    removeEventListener(_type, listener) { proofPortListeners.delete(listener); },
    start() {},
    postMessage(message) {
      const data = message.kind === "tkr.proof.capture-evidence" ? {
        kind: "tkr.proof.capture-evidence",
        nodeIdentity: "context-1:node-1",
        audioCaptureWindows: {},
      } : {
        kind: "tkr.proof.capture-window-ack",
        generation: message.generation,
        active: message.active,
        nodeIdentity: "context-1:node-1",
        currentFrame: Math.round(window.__tkrMobileAudioContext.currentTime * window.__tkrMobileAudioContext.sampleRate),
        sampleRate: window.__tkrMobileAudioContext.sampleRate,
        clockEpochMs: Date.now(),
      };
      for (const listener of [...proofPortListeners]) listener({ data });
    },
  };
  const proofNode = { port: proofPort };
  const proofContext = { contextId: 1, processorId: 1, nodeIdentity: "context-1:node-1", node: proofNode };
  const window = {
    __mobile: { tick: 1, board: "title", error: null },
    __tkrMobilePendingCuePlay: true,
    __tkrMobilePendingCueVoice: 1,
    __tkrMobileAudioContext: { state: "running", currentTime: 0, sampleRate: 48_000 },
    __tkrMobileOutputGates: [{ context: { currentTime: 4 }, gain: { setValueAtTime() {} } }],
    __tkrMobileOutputTapProcessorIds: [...outputTapProcessorIds],
    __tkrMobileOutputTaps: new Map(),
    __tkrMobileOutputRecords: [{ direction: "out", kind: "play", voice: 1, processorId: 1, nodeIdentity: "context-1:node-1" }],
    __tkrMobileFixtureCuePlayAcknowledgement: {
      kind: "tkr.proof.play-ack",
      voice: 1,
      requestOrder: 3,
      atEpochMs: Date.now(),
      processorId: 1,
      nodeIdentity: "context-1:node-1",
    },
    __tkrMobileAudioNodes: new Map([["context-1:node-1", proofContext]]),
    __tkrMobileRenderedPcmSampler: undefined,
  };
  const analyserHistoryMs = 2_048 / 48_000 * 1_000;
  let tapDisconnected = false;
  let tapReconnected = false;
  const meter = (processorId) => () => {
    const now = Date.now();
    if (currentScenario === null) return 0;
    const sampler = window.__tkrMobileRenderedPcmSampler;
    const baseline = sampler?.audioClockBaseline ?? window.__tkrMobileAudioContext.currentTime;
    const elapsedMs = now - window.__tkrMobileCaptureStartedAtEpochMs;
    const audioElapsedMs = Math.max(0, elapsedMs - (currentScenario.contextStallMs ?? 0));
    const tap = window.__tkrMobileOutputTaps.get(`context-1:node-${processorId}`);
    if (processorId === 1 && !tapDisconnected && Number.isFinite(currentScenario.disconnectTapAtMs)
      && elapsedMs >= currentScenario.disconnectTapAtMs && tap.connectedToDestination) {
      tap.connectedToDestination = false;
      tap.connectionGeneration += 1;
      tapDisconnected = true;
    }
    if (processorId === 1 && !tapReconnected && Number.isFinite(currentScenario.reconnectTapAtMs)
      && elapsedMs >= currentScenario.reconnectTapAtMs && !tap.connectedToDestination) {
      tap.connectedToDestination = true;
      tap.connectionGeneration += 1;
      tapReconnected = true;
    }
    window.__tkrMobileAudioContext.currentTime = baseline + audioElapsedMs / 1_000;
    return audioElapsedMs < (sampler?.bufferDurationMs ?? analyserHistoryMs)
      ? currentScenario.preWindowPeak
      : (currentScenario[`pagePeak${processorId}`] ?? currentScenario.pagePeak);
  };
  for (const processorId of new Set(outputTapProcessorIds)) {
    const nodeIdentity = `context-1:node-${processorId}`;
    window.__tkrMobileOutputTaps.set(nodeIdentity, {
      processorId,
      nodeIdentity,
      context: window.__tkrMobileAudioContext,
      analyser: { fftSize: 2_048 },
      meter: meter(processorId),
      connectedToDestination: processorId === 1,
      connectionGeneration: processorId === 1 ? 1 : 0,
    });
  }
  window.__tkrMobileReleaseFixtureCue = () => {
    const acknowledgement = {
      kind: "tkr.proof.play-ack",
      voice: 1,
      requestOrder: 3,
      atEpochMs: Date.now(),
      processorId: 1,
      nodeIdentity: "context-1:node-1",
    };
    window.__tkrMobileFixtureCuePlayAcknowledgement = acknowledgement;
    window.__tkrMobileOutputRecords.push({ direction: "in", ...acknowledgement });
  };
  const page = {
    async waitForFunction(predicate, argument) {
      if (!predicate(argument)) throw new Error("fake mobile page predicate did not pass");
    },
    async evaluate(callback, argument) {
      return callback(argument);
    },
  };
  const adb = () => ({ status: 0, stdout: "", stderr: "" });
  const runAdb = (...args) => {
    if (args[1] === "uiautomator") return { status: 0, stdout: "", stderr: "" };
    if (args[1] === "cat" && args[2] === "/sdcard/tkr-audio-consent.xml") {
      return {
        status: 0,
        stdout: '<hierarchy><node package="com.android.systemui" text="Start now" bounds="[0,0][100,100]"/></hierarchy>',
        stderr: "",
      };
    }
    if (args.includes("com.tkreawakened.audiocapture.MARK")) {
      pendingMark = { delayRemaining: markCount === 0 ? lateMarkPolls : 0 };
      markCount += 1;
      return { status: 0, stdout: "", stderr: "" };
    }
    if (args.includes("com.tkreawakened.audiocapture.STOP")) {
      report.status = "complete";
      report.samples = 48_128;
      return { status: 0, stdout: "", stderr: "" };
    }
    if (args.includes("files/capture.json")) {
      let appliedMark = false;
      if (pendingMark !== null) {
        if (pendingMark.delayRemaining > 0) {
          pendingMark.delayRemaining -= 1;
          return { status: 0, stdout: JSON.stringify(report), stderr: "" };
        }
        report.windowGeneration += 1;
        currentScenario = scenarios[report.windowGeneration - 1] ?? { nonzeroSamples: 0, pagePeak: 0, preWindowPeak: 0 };
        tapDisconnected = false;
        tapReconnected = false;
        window.__tkrMobileAudioContext.state = currentScenario.contextState ?? "running";
        report.samples = 0;
        report.nonzeroSamples = 0;
        report.durationMs = 0;
        report.startedAtEpochMs = Date.now();
        window.__tkrMobileCaptureStartedAtEpochMs = report.startedAtEpochMs;
        if (Number.isInteger(currentScenario.supersedeCueProcessorId)) {
          const processorId = currentScenario.supersedeCueProcessorId;
          const tap = window.__tkrMobileOutputTaps.get(`context-1:node-${processorId}`);
          tap.connectedToDestination = true;
          tap.connectionGeneration += 1;
          const acknowledgement = {
            direction: "in",
            kind: "tkr.proof.play-ack",
            voice: 1,
            requestOrder: 4,
            atEpochMs: Date.now(),
            processorId,
            nodeIdentity: `context-1:node-${processorId}`,
          };
          window.__tkrMobileOutputRecords.push(
            { direction: "out", kind: "play", voice: 1, processorId, nodeIdentity: `context-1:node-${processorId}` },
            acknowledgement,
          );
          window.__tkrMobileFixtureCuePlayAcknowledgement = acknowledgement;
        }
        reportReads = 0;
        pendingMark = null;
        appliedMark = true;
      }
      if (!appliedMark && report.status === "recording" && report.windowGeneration > 0) {
        reportReads += 1;
        const readyRead = report.windowGeneration > positiveWindows.length ? 2 : 3;
        if (reportReads >= readyRead) {
          report.durationMs = 1_000;
          report.samples = 48_128;
          report.nonzeroSamples = currentScenario.nonzeroSamples;
          report.peakNormalized = currentScenario.nonzeroSamples > 0 ? 0.02 : 0;
          report.rmsNormalized = currentScenario.nonzeroSamples > 0 ? 0.003 : 0;
        }
        if (disconnectDuringMutedControl && report.windowGeneration > positiveWindows.length) {
          const tap = window.__tkrMobileOutputTaps.get("context-1:node-1");
          if (tap.connectedToDestination) {
            tap.connectedToDestination = false;
            tap.connectionGeneration += 1;
          }
        }
      }
      return { status: 0, stdout: JSON.stringify(report), stderr: "" };
    }
    return { status: 0, stdout: "", stderr: "" };
  };
  globalThis.window = window;
  globalThis.document = {
    visibilityState: "visible",
    querySelector: () => ({ textContent: "" }),
  };
  try {
    return await runAndroidAudioCapture({
      adb,
      runAdb,
      page,
      playerAppId: "com.tkreawakened.player",
      playerAppLabel: "Player",
      captureApk: "/tmp/capture.apk",
      enterBoard: async () => {
        window.__mobile.board = "demo";
        window.__mobile.tick = 4;
        return { board: "demo" };
      },
    });
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
}

test("rendered page PCM excludes analyser history before the native capture window", async () => {
  const result = await runFakeAndroidAudioCapture({
    positiveWindows: [{ nonzeroSamples: 12, pagePeak: 0.5, preWindowPeak: 0.9 }],
  });
  const rendered = result.positiveWindows[0].rendered;
  equal(rendered.peak, 0.5, `pre-window analyser history leaked into the capture: ${JSON.stringify(rendered)}`);
  equal(rendered.samples.some((sample) => sample.atEpochMs >= rendered.startedAtEpochMs
    && sample.atEpochMs < rendered.startedAtEpochMs + rendered.bufferDurationMs && sample.peak === 0.9), true);
  equal(rendered.samples.filter((sample) => sample.atEpochMs >= rendered.startedAtEpochMs + rendered.bufferDurationMs
    && sample.atEpochMs <= rendered.endedAtEpochMs).every((sample) => sample.peak === 0.5), true);
  equal(result.positiveWindows[0].rendered.bufferDurationMs, 2_048 / 48_000 * 1_000);
  equal(result.positiveWindows[0].rendered.contextClock.valid, true);
  equal(rendered.analyserFftSize, 2_048);
  equal(rendered.analyserSampleRate, 48_000);
  equal(rendered.audioClockBaselineAtEpochMs >= rendered.startedAtEpochMs, true);
  equal(rendered.cueProcessorId, 1);
  deepEqual(rendered.outputTapProcessorIds, [1]);
  equal(rendered.cueProcessorTapped, true);
  equal(rendered.audioClockProgressMs >= rendered.bufferDurationMs, true);
  equal(result.selectedPositiveWindow.windowGeneration, result.capture.windowGeneration);
  equal(result.positiveWindows.every(({ capture, workletGenerationMarkers }) =>
    workletGenerationMarkers.started.acknowledgedAtEpochMs <= capture.startedAtEpochMs), true,
  "selected worklet must acknowledge the generation before native capture starts");
  equal(hasAlignedRenderedCapture(result), false, "analyser-only evidence cannot pass without generated worklet output");
  equal(result.mutedControlCapture.nonzeroSamples, 0);
  equal(result.outputGateCount, 1);
});

test("the selected cue must use the worklet connected to the rendered analyser tap", async () => {
  let failure = "";
  try {
    await runFakeAndroidAudioCapture({
      positiveWindows: [{ nonzeroSamples: 12, pagePeak: 0.5, preWindowPeak: 0.9 }],
      outputTapProcessorIds: [2],
    });
  } catch (error) {
    failure = String(error);
  }
  equal(failure.includes("selected cue processor has no currently connected output tap"), true);
});

test("an unconnected later processor cannot replace the acknowledged cue processor meter", async () => {
  const result = await runFakeAndroidAudioCapture({
    positiveWindows: [{ nonzeroSamples: 12, pagePeak1: 0.5, pagePeak2: 0.99, preWindowPeak: 0.9 }],
    outputTapProcessorIds: [1, 2],
  });
  const rendered = result.positiveWindows[0].rendered;
  equal(rendered.peak, 0.5, `meter from an unconnected processor replaced the acknowledged cue tap: ${JSON.stringify(rendered)}`);
  equal(rendered.cueProcessorId, 1);
  equal(rendered.cueProcessorTapped, true);
  equal(rendered.contextClock.valid, true);
});

test("an output disconnect and reconnect invalidates analyser history from the earlier route", async () => {
  const result = await runFakeAndroidAudioCapture({
    positiveWindows: [{
      nonzeroSamples: 12,
      pagePeak1: 0.5,
      preWindowPeak: 0.9,
      disconnectTapAtMs: 0,
      reconnectTapAtMs: 100,
    }, { nonzeroSamples: 12, pagePeak: 0.5 }],
  });
  const rendered = result.positiveWindows[0].rendered;
  equal(rendered.samples.some((sample) => sample.peak === 0.5
    && sample.outputConnectedToDestination === true
    && sample.connectionGeneration !== rendered.connectionGeneration), true);
  equal(rendered.peak, null);
  equal(rendered.sampleCount, 0);
  equal(rendered.contextClock.valid, false);
  equal(result.selectedPositiveWindow.attempt, 2);
});

test("the acknowledged cue processor remains pinned across a same-voice second-processor ack", async () => {
  const result = await runFakeAndroidAudioCapture({
    positiveWindows: [{
      nonzeroSamples: 12,
      pagePeak1: 0.5,
      pagePeak2: 0.99,
      preWindowPeak: 0.9,
      supersedeCueProcessorId: 2,
    }],
    outputTapProcessorIds: [1, 2],
  });
  equal(result.cuePlayAcknowledgement.processorId, 1);
  equal(result.positiveWindows[0].rendered.cueProcessorId, 1);
  equal(result.positiveWindows[0].rendered.peak, 0.5);
  equal(hasAlignedRenderedCapture(result), false);
});

test("analyser history stays ineligible through a clock stall until full audio-time recovery", async () => {
  const result = await runFakeAndroidAudioCapture({
    positiveWindows: [{ nonzeroSamples: 12, pagePeak: 0.5, preWindowPeak: 0.9, contextStallMs: 120 }],
  });
  const rendered = result.positiveWindows[0].rendered;
  const bufferSeconds = rendered.bufferDurationMs / 1_000;
  const staleSamples = rendered.samples.filter((sample) => sample.atEpochMs >= rendered.startedAtEpochMs + rendered.bufferDurationMs
    && sample.currentTime - rendered.audioClockBaseline < bufferSeconds);
  equal(staleSamples.some((sample) => sample.peak === 0.9), true);
  equal(rendered.peak, 0.5);
  equal(rendered.samples.filter((sample) => sample.currentTime - rendered.audioClockBaseline >= bufferSeconds)
    .every((sample) => sample.peak === 0.5), true);
  equal(hasAlignedRenderedCapture(result), false);
});

test("a native-only positive attempt does not prevent retrying for a paired result", async () => {
  const result = await runFakeAndroidAudioCapture({
    positiveWindows: [
      { nonzeroSamples: 12, pagePeak: 0, preWindowPeak: 0.9 },
      { nonzeroSamples: 12, pagePeak: 0.5, preWindowPeak: 0.9 },
    ],
  });
  equal(result.positiveWindows.length, 2);
  equal(result.positiveWindows[0].capture.nonzeroSamples > 0, true);
  equal(result.positiveWindows[0].rendered.peak, 0);
  equal(result.selectedPositiveWindow.attempt, 2);
  equal(result.renderedCuePeak, 0.5);
  equal(hasAlignedRenderedCapture(result), false);
});

test("native and rendered PCM from different attempts cannot combine into a pass", async () => {
  const result = await runFakeAndroidAudioCapture({
    positiveWindows: [
      { nonzeroSamples: 0, pagePeak: 0.5, preWindowPeak: 0.9 },
      { nonzeroSamples: 12, pagePeak: 0, preWindowPeak: 0 },
    ],
  });
  deepEqual(result.positiveWindows.map((entry) => [entry.capture.nonzeroSamples, entry.rendered.peak]), [[0, 0.5], [12, 0]]);
  equal(result.selectedPositiveWindow.windowGeneration, result.positiveWindows[1].windowGeneration);
  equal(result.capture.windowGeneration, result.renderedCueWindowGeneration);
  equal(result.renderedCuePeak, 0);
  equal(hasAlignedRenderedCapture(result), false);
});

test("a suspended Web Audio context cannot pass the rendered PCM gate", async () => {
  const result = await runFakeAndroidAudioCapture({
    positiveWindows: [{ nonzeroSamples: 12, pagePeak: 0.5, preWindowPeak: 0, contextState: "suspended" }],
  });
  equal(result.positiveWindows[0].rendered.contextStates.includes("suspended"), true);
  equal(result.positiveWindows[0].rendered.contextClock.valid, false);
  equal(result.renderedCuePeak, null);
  equal(hasAlignedRenderedCapture(result), false);
});

test("a native mark delayed beyond five seconds still yields aligned rendered PCM", async () => {
  const result = await runFakeAndroidAudioCapture({
    positiveWindows: [{ nonzeroSamples: 12, pagePeak: 0.5, preWindowPeak: 0.9 }],
    lateMarkPolls: 11,
  });
  equal(result.renderedCuePeak, 0.5);
  equal(result.positiveWindows[0].rendered.contextClock.valid, true);
});
test("production worklet taps bind shared identities to their own AudioContext across relaunches", async () => {
  const initScripts = [];
  const browserContext = {
    addInitScript(...args) {
      initScripts.push(args);
    },
    on() {},
    off() {},
  };
  class NativeAudioContext {
    constructor() {
      this.destination = {};
      this.state = "running";
      this.currentTime = 0;
      this.sampleRate = 48_000;
    }

    createGain() {
      return { gain: { value: 0, setValueAtTime() {} }, connect() {}, disconnect() {} };
    }

    createAnalyser() {
      return { fftSize: 0, getFloatTimeDomainData(samples) { samples.fill(0); }, connect() {} };
    }
  }
  class NativeAudioWorkletNode {
    constructor(context) {
      this.context = context;
      this.port = { addEventListener() {}, postMessage() {}, start() {} };
    }

    connect(destination) {
      return destination;
    }

    disconnect() {}
  }
  const fakeWindow = { AudioContext: NativeAudioContext, AudioWorkletNode: NativeAudioWorkletNode };
  const page = {
    context: () => browserContext,
    url: () => "https://localhost/",
    reload: async () => {},
  };
  const instrumentation = await installMobileWasmProvenance(page, {
    apkPair: {},
    apkSha256: "artifact",
    expectedBankSha256: BANK,
    expectedMidiSha256: MIDI,
    expectedMidiAsset: ASSET,
  });
  runInNewContext(`(${initScripts[1][0].toString()})()`, { window: fakeWindow });
  runInNewContext(`(${initScripts[2][0].toString()})(${JSON.stringify(ASSET.toLowerCase())})`, { window: fakeWindow });
  const firstContext = new fakeWindow.AudioContext();
  const relaunchedContext = new fakeWindow.AudioContext();
  const first = new fakeWindow.AudioWorkletNode(firstContext, "tkr-pcm-processor");
  const firstTap = fakeWindow.__tkrMobileOutputTaps.get(first.__tkrMobileProofNodeIdentity);
  first.connect(firstContext.destination);
  const connectedGeneration = firstTap.connectionGeneration;
  equal(firstTap.connectedToDestination, true);
  const second = new fakeWindow.AudioWorkletNode(firstContext, "tkr-pcm-processor");
  const secondTap = fakeWindow.__tkrMobileOutputTaps.get(second.__tkrMobileProofNodeIdentity);
  equal(secondTap.connectedToDestination, false);
  equal(firstTap.meter === secondTap.meter, false);
  const relaunchedNode = new fakeWindow.AudioWorkletNode(relaunchedContext, "tkr-pcm-processor");
  const relaunchedTap = fakeWindow.__tkrMobileOutputTaps.get(relaunchedNode.__tkrMobileProofNodeIdentity);
  equal(relaunchedTap.context, relaunchedContext);
  equal(relaunchedNode.__tkrMobileProofNodeIdentity === first.__tkrMobileProofNodeIdentity, false);
  equal(fakeWindow.__tkrMobileAudioNodes.get(relaunchedNode.__tkrMobileProofNodeIdentity).context, relaunchedContext);
  first.disconnect();
  equal(firstTap.connectedToDestination, false);
  equal(firstTap.connectionGeneration > connectedGeneration, true);
  first.connect(firstContext.destination);
  equal(firstTap.connectedToDestination, true);
  equal(firstTap.connectionGeneration, connectedGeneration + 2);
  await instrumentation.dispose();
});
test("a route disconnected after positive samples cannot validate the muted control", async () => {
  await rejects(runFakeAndroidAudioCapture({
    positiveWindows: [{ nonzeroSamples: 12, pagePeak: 0.5 }],
    disconnectDuringMutedControl: true,
  }), /selected cue output route disconnected or changed generation during muted control/);
});
