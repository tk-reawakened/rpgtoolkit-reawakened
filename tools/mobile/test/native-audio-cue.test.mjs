import { deepEqual, doesNotMatch, equal, match, rejects, throws } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { createHash, webcrypto } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeDistributionPackage } from "@tk-reawakened/core";
import { INVALID_AUDIO_ASSET, addCompressedAudioProofAssets } from "../compressed-audio-proof-package.mjs";
import { mobileWorkletProofPrefix, observeWorkletAudio } from "../worklet-proof-observer.mjs";
import { createCausalSf3ProofMidi } from "../sf3-proof-midi.mjs";
import { assertMobilePageDecoderUses, assertMobileWorkletDecoderUses, classifyCausalCueCapture, classifyRawWasmResponse, installMobileWasmProvenance, isRawWasmControlResponse, isRawWasmResponse, requireNoUnexpectedRawWasmResponses, requireUnknownWasmControlRejected, selectExactCue, selectMobileWorkletCaptureEvidence, selectShippedWorkletLoads, setSelectedOutputGate, summarizeWorkletPhase, verifyInstrumentedWorklet, verifyMobileApkFixture, verifyMobileApkPair } from "../native-audio-proof.mjs";

const BANK = "a".repeat(64);
const MIDI = "b".repeat(64);
const ASSET = "media/test.mid";
const expected = { expectedBankSha256: BANK, expectedMidiSha256: MIDI, expectedMidiAsset: ASSET };

test("SF3 native proof cue repeats authored notes every 125 ms across a two-second loop", () => {
  const midi = createCausalSf3ProofMidi();
  equal(Buffer.from(midi.subarray(0, 4)).toString("ascii"), "MThd");
  equal(midi[12] * 256 + midi[13], 480);
  const trackLength = midi[18] * 0x1000000 + midi[19] * 0x10000 + midi[20] * 0x100 + midi[21];
  const trackEnd = 22 + trackLength;
  let offset = 22;
  let tick = 0;
  const noteOns = [];
  const noteOffs = [];
  const readVlq = () => {
    let value = 0;
    let byte;
    do {
      byte = midi[offset++];
      value = (value << 7) | (byte & 0x7f);
    } while ((byte & 0x80) !== 0);
    return value;
  };
  while (offset < trackEnd) {
    tick += readVlq();
    const status = midi[offset++];
    if (status === 0xff) {
      const type = midi[offset++];
      const length = readVlq();
      offset += length;
      if (type === 0x2f) break;
      continue;
    }
    if (status === 0xc0 || status === 0xd0) {
      offset += 1;
      continue;
    }
    const note = midi[offset++];
    const velocity = midi[offset++];
    if (status === 0x90 && velocity > 0) noteOns.push({ tick, note });
    else if (status === 0x80 || (status === 0x90 && velocity === 0)) noteOffs.push({ tick, note });
  }
  equal(trackEnd, midi.length);
  equal(noteOns.length, 16);
  equal(noteOffs.length, 16);
  deepEqual(noteOns.map(({ tick: noteTick }) => noteTick), Array.from({ length: 16 }, (_, index) => index * 120));
  deepEqual(noteOffs.map(({ tick: noteTick }) => noteTick), Array.from({ length: 16 }, (_, index) => (index + 1) * 120));
});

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
    contextId: null,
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
    playAcknowledgementOrder: 6,
  });
});

test("rejects a different prepared asset replacing the fixture voice before held play", () => {
  const events = records();
  events.splice(4, 0, { ...events[0], seq: 4.5, direction: "out", kind: "prepared", voice: 1, asset: "media/other.mid" });
  throws(() => selectExactCue(events, expected), /voice 1 was host-prepared/);
});

test("accepts an unrelated prepared voice that plays and ends before the fixture cue", () => {
  const events = records().map((event) => {
    if (event.seq < 3) return event;
    return {
      ...event,
      seq: event.seq + 3,
      voice: event.voice === 1 ? 2 : event.voice,
      requestOrder: event.kind === "play.acknowledged" ? 8 : event.requestOrder,
    };
  });
  events.push({ ...events[0], seq: 3, direction: "out", kind: "prepared", voice: 2, asset: "media/other.mid" });
  events.push({ ...events[0], seq: 4, direction: "out", kind: "play", voice: 2 });
  events.push({ ...events[0], seq: 5, direction: "in", kind: "ended", voice: 2 });
  equal(selectExactCue(events, expected).voice, 2);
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

const causalEvidence = () => {
  const cue = {
    processorId: 1,
    contextId: 1,
    nodeIdentity: "1:1",
    midiAsset: ASSET,
    voice: 1,
    playOrder: 5,
    playAcknowledgementOrder: 6,
    loop: true,
  };
  const phases = ["open-before", "muted", "open-after"].map((name, index) => {
    const generation = index + 1;
    const gain = name === "muted" ? 0 : 1;
    const firstFrame = 130_000 + index * 60_000;
    const connectionGeneration = 7;
    return {
      name,
      capture: {
        status: "recording",
        windowGeneration: generation,
        frames: 48_000,
        durationMs: 1_000,
        sampleRate: 48_000,
        channels: 2,
        readBlocks: 50,
        nonzeroBlocks: gain === 1 ? 4 : 0,
        nonzeroSamples: gain === 1 ? 300 : 0,
        peakNormalized: gain === 1 ? 0.01 : 0,
        rmsNormalized: gain === 1 ? 0.001 : 0,
        targetUid: 42,
      },
      route: {
        nodeIdentity: cue.nodeIdentity,
        processorId: cue.processorId,
        contextId: cue.contextId,
        contextState: "running",
        contextCount: 1,
        connectedToDestination: true,
        connectionGeneration,
      },
      transition: {
        phaseId: name,
        gain,
        nodeIdentity: cue.nodeIdentity,
        processorId: cue.processorId,
        contextId: cue.contextId,
        connectionGeneration,
        targetFrame: 100_000 + index * 100_000,
        observedFrame: 112_000 + index * 100_000,
        sampleRate: 48_000,
        drainFrames: 12_000,
      },
      worklet: {
        valid: true,
        nodeIdentity: cue.nodeIdentity,
        windowGeneration: generation,
        sampleRate: 48_000,
        frames: 48_000,
        quantumCount: 375,
        nonzeroQuanta: 2,
        firstFrame,
        endFrame: firstFrame + 48_000,
      },
    };
  });
  return {
    cue,
    phases,
    outputTrace: [
      { seq: 10, nodeIdentity: cue.nodeIdentity, direction: "out", kind: "play", voice: cue.voice },
      { seq: 11, nodeIdentity: cue.nodeIdentity, direction: "in", kind: "tkr.proof.play-ack",
        voice: cue.voice, requestOrder: cue.playOrder },
    ],
    contextEvents: [
      { seq: 1, contextId: cue.contextId, state: "suspended" },
      { seq: 2, contextId: cue.contextId, state: "running" },
    ],
  };
};

const workletQuanta = (generation = 2) => Array.from({ length: 375 }, (_, index) => ({
  seq: index + 1,
  currentFrame: index * 128,
  sampleRate: 48_000,
  nodeIdentity: "1:1",
  captureGeneration: generation,
  peak: index === 20 || index === 21 ? 0.25 : 0,
  frames: 128,
  channels: 2,
}));

test("summarizes continuous selected-worklet render progress without clock alignment", () => {
  const summary = summarizeWorkletPhase(workletQuanta(), "1:1", 2, 0);
  equal(summary.valid, true);
  equal(summary.frames, 48_000);
  equal(summary.quantumCount, 375);
  equal(summary.nonzeroQuanta, 2);
  equal(Object.hasOwn(summary, "clockEpochMs"), false);
  equal(summarizeWorkletPhase([], "1:1", 2, 0).valid, false);
  const gapSummary = summarizeWorkletPhase(workletQuanta().map((quantum, index) => index === 100
    ? { ...quantum, currentFrame: quantum.currentFrame + 128 } : quantum), "1:1", 2, 0);
  equal(gapSummary.frameGaps > 0, true);
  equal(gapSummary.valid, false);
  equal(summarizeWorkletPhase(workletQuanta().map((quantum) => ({ ...quantum, nodeIdentity: "2:1" })),
    "1:1", 2, 0).valid, false);
  equal(summarizeWorkletPhase(workletQuanta(), "1:1", 2, 1).reason, "worklet phase evidence overflowed");
});

test("accepts only causal selected-route open, muted, reopened native windows", () => {
  const evidence = causalEvidence();
  const verdict = classifyCausalCueCapture({ ...evidence, outputTraceOverflow: false, contextEventOverflow: false, workletOverflow: false });
  equal(verdict.ok, true, JSON.stringify(verdict));
  deepEqual(verdict.phases.map(({ name, gain }) => [name, gain]), [
    ["open-before", 1], ["muted", 0], ["open-after", 1],
  ]);
});

test("accepts complete generation captures when only the diagnostic quantum ring wraps", () => {
  const evidence = causalEvidence();
  const verdict = classifyCausalCueCapture({ ...evidence, outputTraceOverflow: false, contextEventOverflow: false,
    workletOverflow: false, workletDiagnosticRingOverwrites: 4096 });
  equal(verdict.ok, true, JSON.stringify(verdict));
  equal(verdict.workletDiagnosticRingOverwrites, 4096);
  evidence.phases[1].worklet.valid = false;
  const invalidGeneration = classifyCausalCueCapture({ ...evidence, outputTraceOverflow: false,
    contextEventOverflow: false, workletOverflow: false, workletDiagnosticRingOverwrites: 4096 });
  equal(invalidGeneration.ok, false);
});

test("rejects a same-slot prepared replacement after the selected cue acknowledgement", () => {
  const evidence = causalEvidence();
  evidence.outputTrace.push({ seq: 12, nodeIdentity: "1:1", direction: "out", kind: "prepared", voice: 1, asset: ASSET });
  const verdict = classifyCausalCueCapture({ ...evidence, outputTraceOverflow: false, contextEventOverflow: false, workletOverflow: false });
  equal(verdict.ok, false);
  match(verdict.reason, /selected cue or bank changed/);
});

test("rejects an audible other route in the exact muted native window", () => {
  const evidence = causalEvidence();
  evidence.phases[1].capture.nonzeroSamples = 1;
  evidence.phases[1].capture.nonzeroBlocks = 1;
  evidence.phases[1].capture.peakNormalized = 1 / 32768;
  evidence.phases[1].capture.rmsNormalized = 1 / 32768;
  const verdict = classifyCausalCueCapture({ ...evidence, outputTraceOverflow: false, contextEventOverflow: false, workletOverflow: false });
  equal(verdict.ok, false);
  match(verdict.reason, /muted selected-route native control was not exactly silent/);
});

test("rejects route reconnect during the muted phase", () => {
  const evidence = causalEvidence();
  evidence.phases[1].route.connectionGeneration += 1;
  const verdict = classifyCausalCueCapture({ ...evidence, outputTraceOverflow: false, contextEventOverflow: false, workletOverflow: false });
  equal(verdict.ok, false);
});

test("rejects recorder failure when the selected route reopens", () => {
  const evidence = causalEvidence();
  evidence.phases[2].capture.status = "failed";
  const verdict = classifyCausalCueCapture({ ...evidence, outputTraceOverflow: false, contextEventOverflow: false, workletOverflow: false });
  equal(verdict.ok, false);
  match(verdict.reason, /open-after native capture is incomplete/);
});

test("rejects missing phases, event overflow, and incomplete native blocks", () => {
  const evidence = causalEvidence();
  equal(classifyCausalCueCapture({ ...evidence, phases: evidence.phases.slice(0, 2), outputTraceOverflow: false,
    contextEventOverflow: false, workletOverflow: false }).ok, false);
  equal(classifyCausalCueCapture({ ...evidence, outputTraceOverflow: true,
    contextEventOverflow: false, workletOverflow: false }).ok, false);
  evidence.phases[0].capture.nonzeroBlocks = 1;
  equal(classifyCausalCueCapture({ ...evidence, outputTraceOverflow: false,
    contextEventOverflow: false, workletOverflow: false }).ok, false);
});

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const prefix = mobileWorkletProofPrefix();
const production = Buffer.from("registerProcessor('tkr-pcm-processor', class extends AudioWorkletProcessor { process(){return true;} });\n");
const instrumented = Buffer.concat([prefix, production]);
const productionPlayer = Buffer.from("unmodified player bundle");
const instrumentedPlayer = Buffer.concat([Buffer.from("__tkrMobileHostAudioProof"), productionPlayer]);
const manifestFor = (runningPlayer = instrumentedPlayer) => ({
  schema: 1,
  artifact: "instrumented-test-only",
  member: "assets/public/apps/mobile/audio-worklet.js",
  prefixBytes: prefix.length,
  unmodifiedSha256: sha(production),
  recoveredSha256: sha(production),
  instrumentedSha256: sha(instrumented),
  playerMember: "assets/public/apps/mobile/player-mobile.js",
  playerOriginalMember: "assets/public/apps/mobile/player-mobile.original.js",
  playerOriginalSha256: sha(productionPlayer),
  playerInstrumentedSha256: sha(runningPlayer),
});
const derivedPlayers = { baseline: productionPlayer, instrumented: instrumentedPlayer };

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


test("native provenance projection carries selected-node loop and silence captures to the returned evidence", () => {
  const selectedNodeIdentity = "context-a:node-1";
  const projected = selectMobileWorkletCaptureEvidence({
    workletAudioLoopCaptures: [
      { nodeIdentity: selectedNodeIdentity, voice: 7, capturedFrames: 96_000 },
      { nodeIdentity: "context-b:node-2", voice: 8, capturedFrames: 96_000 },
    ],
    workletAudioSilenceCaptures: [
      { nodeIdentity: selectedNodeIdentity, voice: 20, complete: true },
      { nodeIdentity: "context-b:node-3", voice: 21, complete: true },
    ],
  }, selectedNodeIdentity);
  deepEqual(projected.workletAudioLoopCaptures, [{ nodeIdentity: selectedNodeIdentity, voice: 7, capturedFrames: 96_000 }]);
  deepEqual(projected.workletAudioSilenceCaptures, [{ nodeIdentity: selectedNodeIdentity, voice: 20, complete: true }]);
});


test("worklet observer reports each node's shared identity on that node's port", () => {
  const registrations = new Map();
  const sandbox = {
    currentFrame: 0,
    sampleRate: 48_000,
    Float32Array,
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
  first.port.onmessage({ data: { kind: "prepared", message: { voice: 1, asset: "media/host-test.ogg", track: "music" },
    prepared: { channels: 1, samples: Float32Array.of(0.25), outputRateHz: 48_000 }, lengthTicks: 120,
    mobileProofRequestId: "request-audio-1" } });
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
  equal(events.find((event) => event.kind === "prepared").requestId, "request-audio-1");
  const audioMessage = probe.port.sent.find((message) => message.kind === "audio-events");
  equal(audioMessage.audioQuanta.length, 2);
  deepEqual(JSON.parse(JSON.stringify(audioMessage.audioQuanta.map(({ nodeIdentity, peak, frames, channels, captureGeneration, currentFrame, sampleRate }) => ({
    nodeIdentity, peak, frames, channels, captureGeneration, currentFrame, sampleRate,
  })))), [
    { nodeIdentity: "context-a:node-1", peak: 0.5, frames: 2, channels: 1, captureGeneration: 7, currentFrame: 128, sampleRate: 48_000 },
    { nodeIdentity: "context-b:node-1", peak: 0, frames: 2, channels: 1, captureGeneration: null, currentFrame: 130, sampleRate: 48_000 },
  ]);
  deepEqual(JSON.parse(JSON.stringify(audioMessage.audioCaptureWindows["7"])), {
    audioQuanta: [{
      seq: 1,
      currentFrame: 128,
      sampleRate: 48_000,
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

test("worklet observer reports captured partial-loop signal instead of default silence", () => {
  const registrations = new Map();
  const sandbox = {
    currentFrame: 512,
    sampleRate: 48_000,
    Float32Array,
    registerProcessor(name, Processor) {
      registrations.set(name, Processor);
    },
  };
  runInNewContext(`(${observeWorkletAudio.toString()})()`, sandbox);
  class NativeProcessor {
    constructor() {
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
  const processor = new (registrations.get("tkr-pcm-processor"))();
  processor.port.onmessage({ data: { kind: "tkr.proof.node-identity", nodeIdentity: "context-a:node-1" } });
  processor.port.onmessage({ data: {
    kind: "prepared",
    message: { kind: "load", voice: 11, asset: "Media/host-opus.ogg", track: "music" },
    prepared: { channels: 2, samples: new Float32Array(256), outputRateHz: 48_000 },
    lengthTicks: 30,
  } });
  processor.port.onmessage({ data: { kind: "message", message: {
    kind: "play", voice: 11, track: "music", cue: 11, loop: true, positionTicks: 0, volume: 100,
  } } });
  for (let quantum = 0; quantum < 2; quantum += 1) {
    const left = new Float32Array(128).fill(0.25);
    const right = new Float32Array(128).fill(-0.5);
    processor.process([], [[left, right]], {});
    sandbox.currentFrame += 128;
  }
  sandbox.registerProcessor("tkr-wasm-source-probe", NativeProcessor);
  const probe = new (registrations.get("tkr-wasm-source-probe"))();
  probe.port.onmessage({ data: "audio-events" });
  const capture = probe.port.sent.find((message) => message.kind === "audio-events").hostAudioLoopCaptures[0];
  equal(capture.capturedFrames, 256);
  equal(capture.complete, false);
  equal(capture.outputPeak, 0.5);
});

test("worklet loop capture is bound to node and voice when processors reuse a voice id", () => {
  const registrations = new Map();
  const sandbox = {
    currentFrame: 0,
    sampleRate: 48_000,
    Float32Array,
    Uint8Array,
    registerProcessor(name, Processor) {
      registrations.set(name, Processor);
    },
  };
  runInNewContext(`(${observeWorkletAudio.toString()})()`, sandbox);
  class NativeProcessor {
    constructor() {
      this.sink = { currentBank: null, currentBankBytes: null };
      this.port = { sent: [], onmessage() {}, postMessage(message) { this.sent.push(message); } };
    }
    process() { return true; }
  }
  sandbox.registerProcessor("tkr-pcm-processor", NativeProcessor);
  const Processor = registrations.get("tkr-pcm-processor");
  const first = new Processor();
  const second = new Processor();
  const firstSamples = Float32Array.from({ length: 250 }, (_, frame) => Math.sin(frame * Math.PI * 2 * 5 / 250) * 0.2);
  const secondSamples = Float32Array.from({ length: 250 }, (_, frame) => Math.cos(frame * Math.PI * 2 * 3 / 250) * 0.3);
  const start = (processor, nodeIdentity, asset, samples) => {
    processor.port.onmessage({ data: { kind: "tkr.proof.node-identity", nodeIdentity } });
    const inputByte = asset === "Media/host-opus.ogg" ? 1 : 2;
    processor.port.onmessage({ data: { kind: "message", message: {
      kind: "load", voice: 7, asset, track: "music", data: Uint8Array.of(inputByte),
    } } });
    processor.port.onmessage({ data: {
      kind: "prepared",
      message: { kind: "load", voice: 7, asset, track: "music" },
      prepared: { channels: 1, samples, outputRateHz: 48_000 },
      lengthTicks: 30,
    } });
    processor.port.postMessage({ kind: "ready", voice: 7, lengthTicks: 30 });
    processor.port.onmessage({ data: { kind: "message", message: {
      kind: "play", voice: 7, track: "music", cue: 1, loop: true, positionTicks: 0,
    } } });
  };
  start(first, "context-a:node-1", "Media/host-opus.ogg", firstSamples);
  start(second, "context-a:node-2", "Media/host-vorbis.ogg", secondSamples);
  for (let quantum = 0; quantum < 9; quantum += 1) {
    const frameOffset = sandbox.currentFrame % 250;
    first.process([], [[Float32Array.from({ length: 128 }, (_, frame) => firstSamples[(frameOffset + frame) % 250])]], {});
    second.process([], [[Float32Array.from({ length: 128 }, (_, frame) => secondSamples[(frameOffset + frame) % 250])]], {});
    sandbox.currentFrame += 128;
  }
  first.port.onmessage({ data: { kind: "message", message: { kind: "stop", voice: 7, track: "music" } } });
  second.port.onmessage({ data: { kind: "message", message: { kind: "stop", voice: 7, track: "music" } } });
  sandbox.registerProcessor("tkr-wasm-source-probe", NativeProcessor);
  const probe = new (registrations.get("tkr-wasm-source-probe"))();
  probe.port.onmessage({ data: "audio-events" });
  const audio = probe.port.sent.find((message) => message.kind === "audio-events");
  const captures = audio.hostAudioLoopCaptures;
  equal(captures.length, 2);
  const firstCapture = captures.find((capture) => capture.nodeIdentity === "context-a:node-1");
  const secondCapture = captures.find((capture) => capture.nodeIdentity === "context-a:node-2");
  equal(firstCapture.asset, "media/host-opus.ogg");
  equal(secondCapture.asset, "media/host-vorbis.ogg");
  equal(firstCapture.voice, 7);
  const firstLoad = audio.events.find((event) => event.kind === "load" && event.nodeIdentity === "context-a:node-1");
  const secondLoad = audio.events.find((event) => event.kind === "load" && event.nodeIdentity === "context-a:node-2");
  equal(firstLoad.assetDataByteLength, 1);
  equal(secondLoad.assetDataByteLength, 1);
  deepEqual(Array.from(firstLoad.midiBytes), [1]);
  deepEqual(Array.from(secondLoad.midiBytes), [2]);
  equal(secondCapture.voice, 7);
  equal(firstCapture.capturedFrames, 1000);
  equal(secondCapture.capturedFrames, 1000);
  equal(firstCapture.repeatMaxError, 0);
  equal(secondCapture.repeatMaxError, 0);
  equal(firstCapture.sourceMaxError, 0);
  equal(secondCapture.sourceMaxError, 0);
  equal(firstCapture.frameSequenceValid, true);
  equal(secondCapture.frameSequenceValid, true);
  equal(firstCapture.complete, true);
  equal(secondCapture.complete, true);
  equal(firstCapture.soleContributor, true);
  equal(secondCapture.soleContributor, true);
  equal(firstCapture.periodFrames, 250);
  equal(secondCapture.periodFrames, 250);
  equal(firstCapture.stopFrame, 9 * 128);
  equal(secondCapture.stopFrame, 9 * 128);
});

test("worklet rejects a nonzero perfectly periodic signal that is not the selected prepared PCM", () => {
  const registrations = new Map();
  const sandbox = {
    currentFrame: 0,
    sampleRate: 48_000,
    Float32Array,
    registerProcessor(name, Processor) {
      registrations.set(name, Processor);
    },
  };
  runInNewContext(`(${observeWorkletAudio.toString()})()`, sandbox);
  class NativeProcessor {
    constructor() {
      this.port = { sent: [], onmessage() {}, postMessage(message) { this.sent.push(message); } };
    }
    process() { return true; }
  }
  sandbox.registerProcessor("tkr-pcm-processor", NativeProcessor);
  const processor = new (registrations.get("tkr-pcm-processor"))();
  processor.port.onmessage({ data: { kind: "tkr.proof.node-identity", nodeIdentity: "context-a:node-1" } });
  const selectedSamples = Float32Array.from({ length: 256 }, (_, frame) => Math.sin(frame * Math.PI / 16) * 0.2);
  processor.port.onmessage({ data: {
    kind: "prepared",
    message: { kind: "load", voice: 11, asset: "Media/host-opus.ogg", track: "music" },
    prepared: { channels: 1, samples: selectedSamples, outputRateHz: 48_000 },
    lengthTicks: 30,
  } });
  processor.port.onmessage({ data: { kind: "message", message: {
    kind: "play", voice: 11, track: "music", cue: 11, loop: true, positionTicks: 0,
  } } });
  const wrongSourcePeriod = Float32Array.from({ length: 256 }, (_, frame) => Math.cos(frame * Math.PI / 32) * 0.25);
  for (let quantum = 0; quantum < 8; quantum += 1) {
    const frameOffset = sandbox.currentFrame % 256;
    const output = Float32Array.from({ length: 128 }, (_, frame) => wrongSourcePeriod[(frameOffset + frame) % 256]);
    processor.process([], [[output]], {});
    sandbox.currentFrame += 128;
  }
  sandbox.registerProcessor("tkr-wasm-source-probe", NativeProcessor);
  const probe = new (registrations.get("tkr-wasm-source-probe"))();
  probe.port.onmessage({ data: "audio-events" });
  const capture = probe.port.sent.find((message) => message.kind === "audio-events").hostAudioLoopCaptures[0];
  equal(capture.capturedFrames, 1024);
  equal(capture.complete, true);
  equal(capture.repeatMaxError, 0);
  equal(capture.outputPeak > 0.001, true);
  equal(capture.sourceMaxError > 0.001, true);
});

test("worklet rejects a matching prepared signal while another voice can contribute on the same node", () => {
  const registrations = new Map();
  const sandbox = {
    currentFrame: 0,
    sampleRate: 48_000,
    Float32Array,
    Uint8Array,
    registerProcessor(name, Processor) {
      registrations.set(name, Processor);
    },
  };
  runInNewContext(`(${observeWorkletAudio.toString()})()`, sandbox);
  class NativeProcessor {
    constructor() {
      this.ended = false;
      this.port = { sent: [], onmessage() {}, postMessage(message) { this.sent.push(message); } };
    }
    process(_inputs, outputs) {
      const channel = outputs?.[0]?.[0];
      if (!this.ended) {
        if (channel !== undefined) {
          for (let frame = 0; frame < channel.length; frame += 1) channel[frame] += 0.0001;
        }
        this.ended = true;
        this.port.postMessage({ kind: "ended", voice: 12 });
      }
      return true;
    }
  }
  sandbox.registerProcessor("tkr-pcm-processor", NativeProcessor);
  const WorkletProcessor = registrations.get("tkr-pcm-processor");
  equal(typeof WorkletProcessor, "function");
  const processor = new WorkletProcessor();
  processor.port.onmessage({ data: { kind: "tkr.proof.node-identity", nodeIdentity: "context-a:node-1" } });
  const selectedSamples = Float32Array.from({ length: 256 }, (_, frame) => Math.sin(frame * Math.PI / 16) * 0.2);
  const otherSamples = Float32Array.from({ length: 256 }, (_, frame) => Math.cos(frame * Math.PI / 32) * 0.3);
  const prepare = (voice, asset, data, samples) => {
    processor.port.onmessage({ data: { kind: "message", message: { kind: "load", voice, asset, track: "music", data } } });
    processor.port.onmessage({ data: {
      kind: "prepared",
      message: { kind: "load", voice, asset, track: "music" },
      prepared: { channels: 1, samples, outputRateHz: 48_000 },
      lengthTicks: 30,
    } });
    processor.port.postMessage({ kind: "ready", voice, lengthTicks: 30 });
  };
  prepare(11, "Media/host-opus.ogg", Uint8Array.of(1), selectedSamples);
  processor.port.onmessage({ data: { kind: "message", message: {
    kind: "play", voice: 11, track: "music", cue: 11, loop: true, positionTicks: 0,
  } } });
  // Start the competing finite voice after capture begins; its last samples and `ended` notification occur
  // inside the same render quantum, so only a pre-render active-voice snapshot can detect the contribution.
  prepare(12, "Media/host-vorbis.ogg", Uint8Array.of(2), otherSamples);
  processor.port.onmessage({ data: { kind: "message", message: {
    kind: "play", voice: 12, track: "music", cue: 12, loop: false, positionTicks: 0,
  } } });
  for (let quantum = 0; quantum < 8; quantum += 1) {
    const frameOffset = sandbox.currentFrame % 256;
    processor.process([], [[Float32Array.from({ length: 128 }, (_, frame) => selectedSamples[(frameOffset + frame) % 256])]], {});
    sandbox.currentFrame += 128;
  }
  sandbox.registerProcessor("tkr-wasm-source-probe", NativeProcessor);
  const probe = new (registrations.get("tkr-wasm-source-probe"))();
  probe.port.onmessage({ data: "audio-events" });
  const capture = probe.port.sent.find((message) => message.kind === "audio-events").hostAudioLoopCaptures[0];
  equal(capture.capturedFrames, 1024);
  equal(capture.repeatMaxError > 0, true);
  equal(capture.repeatMaxError < 0.001, true);
  equal(capture.sourceMaxError > 0, true, "the competing voice contributed a nonzero sample");
  equal(capture.sourceMaxError < 0.001, true, "the competitor stays within the selected-PCM error tolerance");
  equal(capture.soleContributor, false);
});

test("worklet flags a real mid-capture render-frame gap", () => {
  const registrations = new Map();
  const sandbox = {
    currentFrame: 0,
    sampleRate: 48_000,
    Float32Array,
    registerProcessor(name, Processor) {
      registrations.set(name, Processor);
    },
  };
  runInNewContext(`(${observeWorkletAudio.toString()})()`, sandbox);
  class NativeProcessor {
    constructor() {
      this.port = { sent: [], onmessage() {}, postMessage(message) { this.sent.push(message); } };
    }
    process() { return true; }
  }
  sandbox.registerProcessor("tkr-pcm-processor", NativeProcessor);
  const processor = new (registrations.get("tkr-pcm-processor"))();
  processor.port.onmessage({ data: { kind: "tkr.proof.node-identity", nodeIdentity: "context-a:node-1" } });
  const samples = Float32Array.from({ length: 256 }, (_, frame) => Math.sin(frame * Math.PI / 16) * 0.2);
  processor.port.onmessage({ data: {
    kind: "prepared",
    message: { kind: "load", voice: 11, asset: "Media/host-opus.ogg", track: "music" },
    prepared: { channels: 1, samples, outputRateHz: 48_000 },
    lengthTicks: 30,
  } });
  processor.port.onmessage({ data: { kind: "message", message: {
    kind: "play", voice: 11, track: "music", cue: 11, loop: true, positionTicks: 0,
  } } });
  processor.process([], [[samples.slice(0, 128)]], {});
  sandbox.currentFrame = 256;
  processor.process([], [[samples.slice(0, 128)]], {});
  sandbox.registerProcessor("tkr-wasm-source-probe", NativeProcessor);
  const probe = new (registrations.get("tkr-wasm-source-probe"))();
  probe.port.onmessage({ data: "audio-events" });
  const capture = probe.port.sent.find((message) => message.kind === "audio-events").hostAudioLoopCaptures[0];
  equal(capture.capturedFrames, 256);
  equal(capture.frameSequenceValid, false);
});

test("worklet measures isolated silence after rejecting the selected invalid-media load", () => {
  const registrations = new Map();
  const sandbox = {
    currentFrame: 0,
    sampleRate: 48_000,
    Float32Array,
    Uint8Array,
    registerProcessor(name, Processor) {
      registrations.set(name, Processor);
    },
  };
  runInNewContext(`(${observeWorkletAudio.toString()})()`, sandbox);
  class NativeProcessor {
    constructor() {
      this.port = { sent: [], onmessage() {}, postMessage(message) { this.sent.push(message); } };
    }
    process() { return true; }
  }
  sandbox.registerProcessor("tkr-pcm-processor", NativeProcessor);
  const processor = new (registrations.get("tkr-pcm-processor"))();
  processor.port.onmessage({ data: { kind: "tkr.proof.node-identity", nodeIdentity: "context-a:node-1" } });
  const voice = 42;
  processor.port.onmessage({ data: { kind: "message", message: {
    kind: "load", voice, track: "music", asset: INVALID_AUDIO_ASSET,
  } } });
  processor.port.postMessage({ kind: "error", voice, code: "format.unsupported" });
  for (let quantum = 0; quantum < 94; quantum += 1) {
    processor.process([], [[new Float32Array(128)]], {});
    sandbox.currentFrame += 128;
  }
  processor.port.onmessage({ data: { kind: "message", message: { kind: "stop", voice, track: "music" } } });
  sandbox.registerProcessor("tkr-wasm-source-probe", NativeProcessor);
  const probe = new (registrations.get("tkr-wasm-source-probe"))();
  probe.port.onmessage({ data: "audio-events" });
  const audio = probe.port.sent.find((message) => message.kind === "audio-events");
  const silence = audio.invalidAudioSilenceCaptures[0];
  equal(silence.nodeIdentity, "context-a:node-1");
  equal(silence.voice, voice);
  equal(silence.asset, INVALID_AUDIO_ASSET.toLowerCase());
  equal(silence.startFrame, 0);
  equal(silence.firstOutputFrame, 0);
  equal(silence.stopFrame, 94 * 128);
  equal(silence.capturedFrames, 94 * 128);
  equal(silence.capturedFrames >= 12_000, true);
  equal(silence.outputPeak, 0);
  equal(silence.frameSequenceValid, true);
  equal(silence.isolated, true);
  equal(audio.events.find((event) => event.kind === "error").code, "format.unsupported");
});

test("page gate receiver accepts three phase-local acknowledgements on one observer processor", async () => {
  const registrations = new Map();
  const listeners = new Set();
  const workletMessages = [];
  const sampleRate = 48_000;
  const nodeIdentity = "context-a:node-1";
  let sequence = 10;
  let processor;
  const context = { state: "running", currentTime: 256 / sampleRate, sampleRate };
  const window = {
    __tkrMobileAudioNodes: new Map(),
    __tkrMobileOutputGates: [],
    __tkrMobileOutputTaps: new Map(),
    __tkrMobileAudioContexts: new Map([["context-a", context]]),
    __tkrMobileOutputRecords: [{ seq: sequence, nodeIdentity, kind: "tkr.proof.play-ack", direction: "in" }],
  };
  const record = (direction, message) => {
    window.__tkrMobileOutputRecords.push({ ...message, seq: ++sequence, nodeIdentity, direction });
  };
  const pagePort = {
    addEventListener(type, listener) {
      if (type === "message") listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === "message") listeners.delete(listener);
    },
    start() {},
    postMessage(message) {
      record("out", message);
      processor.port.onmessage({ data: message });
      for (let call = 0; call < 100; call += 1) {
        processor.process([], [[new Float32Array(128)]], {});
        sandbox.currentFrame += 128;
        context.currentTime = sandbox.currentFrame / sampleRate;
        if (workletMessages.some((entry) => entry.kind === "tkr.proof.gate-phase-ack" && entry.phaseId === message.phaseId)) break;
      }
    },
  };
  const sandbox = {
    currentFrame: 256,
    sampleRate,
    registerProcessor(name, Processor) {
      registrations.set(name, Processor);
    },
  };
  runInNewContext(`(${observeWorkletAudio.toString()})()`, sandbox);
  class NativeProcessor {
    constructor() {
      this.sink = { currentBank: null, currentBankBytes: null };
      this.port = {
        onmessage() {},
        postMessage(message) {
          workletMessages.push(message);
          record("in", message);
          for (const listener of listeners) listener({ data: message });
        },
      };
    }
    process() {
      return true;
    }
  }
  sandbox.registerProcessor("tkr-pcm-processor", NativeProcessor);
  processor = new (registrations.get("tkr-pcm-processor"))();
  processor.port.onmessage({ data: { kind: "tkr.proof.node-identity", nodeIdentity } });
  const acknowledgement = { nodeIdentity, processorId: 1, contextId: "context-a", seq: 10 };
  const gainCalls = [];
  const gain = {
    cancelScheduledValues(time) {
      gainCalls.push(["cancel", time]);
    },
    setValueAtTime(value, time) {
      gainCalls.push(["set", value, time]);
    },
  };
  const entry = { processorId: 1, contextId: "context-a", context, node: { port: pagePort } };
  window.__tkrMobileAudioNodes.set(nodeIdentity, entry);
  window.__tkrMobileOutputGates.push({ nodeIdentity, processorId: 1, context, gain });
  window.__tkrMobileOutputTaps.set(nodeIdentity, { connectedToDestination: true, connectionGeneration: 1 });
  const page = {
    evaluate(callback, args) {
      return runInNewContext(`(${callback.toString()})(args)`, { args, window, setTimeout, clearTimeout, Promise });
    },
  };
  const phases = [["open-before", 1], ["muted", 0], ["open-after", 1]];
  const results = [];
  for (const [phaseId, phaseGain] of phases) {
    results.push(await setSelectedOutputGate(page, acknowledgement, phaseId, phaseGain, 12_000));
  }
  deepEqual(results.map(({ phaseId, gain: phaseGain }) => [phaseId, phaseGain]), phases);
  deepEqual(results.map(({ gateDiagnostics }) => gateDiagnostics.controlReceiveCount), [1, 1, 1]);
  deepEqual(results.map(({ gateDiagnostics }) => gateDiagnostics.workletControlReceiveCount), [1, 1, 1]);
  deepEqual(results.map(({ gateDiagnostics }) => gateDiagnostics.workletLifetimeControlReceiveCount), [1, 2, 3]);
  deepEqual(results.map(({ gateDiagnostics }) => gateDiagnostics.acknowledgementSendCount), [1, 1, 1]);
  deepEqual(results.map(({ gateDiagnostics }) => gateDiagnostics.workletAcknowledgementSendCount), [1, 1, 1]);
  deepEqual(results.map(({ gateDiagnostics }) => gateDiagnostics.workletLifetimeAcknowledgementSendCount), [1, 2, 3]);
  equal(workletMessages.filter((message) => message.kind === "tkr.proof.gate-phase-ack").length, 3);
  equal(gainCalls.filter(([kind]) => kind === "set").length, 3);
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

test("verifies compressed-audio bytes and format identity from the package inside the APK", () => {
  const root = mkdtempSync(join(tmpdir(), "mobile-compressed-apk-"));
  const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const files = new Map();
  const compressedAudio = addCompressedAudioProofAssets(files, sourceRoot);
  const createApk = (assetFiles, metadata, name) => {
    const packageFiles = [
      { path: "Main/demo.gam", bytes: Uint8Array.of(1) },
      ...[...assetFiles].map(([path, bytes]) => ({ path, bytes })),
    ];
    const packageResult = writeDistributionPackage({
      files: packageFiles,
      manifest: { schema: 3, main: "Main/demo.gam", index: packageFiles.map(({ path }) => path) },
    });
    if (!packageResult.ok) throw new Error(`could not create APK test package: ${packageResult.error.message}`);
    const packageBytes = packageResult.value;
    const packageFile = "demo.tpk";
    const packageMember = `assets/public/public/${packageFile}`;
    const memberPath = join(root, packageMember);
    mkdirSync(dirname(memberPath), { recursive: true });
    writeFileSync(memberPath, packageBytes);
    writeFileSync(`${memberPath}.json`, JSON.stringify({
      file: packageFile,
      sha256: sha(packageBytes),
      size: packageBytes.length,
      gameId: "fixture-game",
    }));
    const apkPath = join(root, name);
    execFileSync("zip", ["-qr", apkPath, "assets"], { cwd: root });
    return {
      apkPath,
      fixture: {
        package: { file: packageFile, sha256: sha(packageBytes), size: packageBytes.length, gameId: "fixture-game" },
        compressedAudio: metadata,
      },
    };
  };
  try {
    const valid = createApk(files, compressedAudio, "valid.apk");
    const identity = verifyMobileApkFixture(valid.apkPath, valid.fixture).compressedAudioAssets;
    equal(identity.length, compressedAudio.fixtures.length + 1);
    for (const fixture of compressedAudio.fixtures) {
      const row = identity.find((entry) => entry.format === fixture.format);
      equal(row.asset, fixture.asset);
      equal(row.size, fixture.size);
      equal(row.sha256, fixture.sha256);
      equal(row.formatIdentity, fixture.format);
    }

    const changedBytes = new Map(files);
    const opus = compressedAudio.fixtures.find(({ format }) => format === "ogg-opus");
    const altered = new Uint8Array(changedBytes.get(opus.asset));
    altered[0] ^= 0xff;
    changedBytes.set(opus.asset, altered);
    const changed = createApk(changedBytes, compressedAudio, "changed.apk");
    throws(() => verifyMobileApkFixture(changed.apkPath, changed.fixture), /member differs from its declared format\/size\/SHA identity/);

    const wrongFormatBytes = new Map(files);
    const vorbis = compressedAudio.fixtures.find(({ format }) => format === "ogg-vorbis");
    const vorbisBytes = new Uint8Array(wrongFormatBytes.get(vorbis.asset));
    wrongFormatBytes.set(opus.asset, vorbisBytes);
    const wrongFormatMetadata = structuredClone(compressedAudio);
    const opusRow = wrongFormatMetadata.fixtures.find(({ format }) => format === "ogg-opus");
    opusRow.size = vorbisBytes.byteLength;
    opusRow.sha256 = sha(vorbisBytes);
    const wrongFormat = createApk(wrongFormatBytes, wrongFormatMetadata, "wrong-format.apk");
    throws(() => verifyMobileApkFixture(wrongFormat.apkPath, wrongFormat.fixture),
      /does not match its independently pinned packaged-byte identity/);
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
  const writeApk = (apkPath, { instrumented: isInstrumented, control = controlBytes, includeControl = isInstrumented,
    runningPlayer = isInstrumented ? instrumentedPlayer : productionPlayer }) => {
    const source = join(root, isInstrumented ? "proof" : "baseline");
    const mobileAssets = join(source, "assets", "public", "apps", "mobile");
    const fixtureAssets = join(source, "assets", "public", "public");
    mkdirSync(mobileAssets, { recursive: true });
    mkdirSync(fixtureAssets, { recursive: true });
    writeFileSync(join(mobileAssets, "audio-worklet.js"), isInstrumented ? Buffer.concat([prefix, production]) : production);
    writeFileSync(join(mobileAssets, "player-mobile.js"), runningPlayer);
    if (isInstrumented) {
      writeFileSync(join(mobileAssets, "player-mobile.original.js"), productionPlayer);
      writeFileSync(join(mobileAssets, "audio-worklet.provenance.json"), JSON.stringify(manifestFor(runningPlayer)));
    }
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
    const result = verifyMobileApkPair(proofApk, baselineApk, fixture, derivedPlayers);
    deepEqual(result.rawWasmControlSha256, sha(controlBytes));
    deepEqual(result.playerDerivedFromSources, { baselineSha256: sha(productionPlayer), instrumentedSha256: sha(instrumentedPlayer) });
    throws(() => verifyMobileApkPair(proofApk, baselineApk, fixture), /independently derived/);
    throws(() => verifyMobileApkPair(proofApk, baselineApk, fixture, { baseline: productionPlayer, instrumented: productionPlayer }),
      /independently derived/);

    // An arbitrary altered player that carries the proof marker, with a self-consistent manifest digest, is rejected.
    const alteredPlayer = Buffer.concat([instrumentedPlayer, Buffer.from(";globalThis.__tkrMobileHostAudioProof.prepared=()=>'audio-1';")]);
    const alteredApk = join(root, "altered-player.apk");
    writeApk(alteredApk, { instrumented: true, runningPlayer: alteredPlayer });
    throws(() => verifyMobileApkPair(alteredApk, baselineApk, fixture, derivedPlayers),
      /running player is not byte-identical to the proof-instrumented bundle derived from these sources/);
    // A baseline whose player differs from the source-derived ordinary bundle is rejected even if both APKs agree.
    const drifted = Buffer.from("drifted player bundle");
    throws(() => verifyMobileApkPair(proofApk, baselineApk, fixture, { baseline: drifted, instrumented: instrumentedPlayer }),
      /baseline APK player is not byte-identical/);

    const invalidControlApk = join(root, "invalid-control.apk");
    writeApk(invalidControlApk, { instrumented: true, control: Buffer.from("not wasm") });
    throws(() => verifyMobileApkPair(invalidControlApk, baselineApk, fixture, derivedPlayers), /raw-Wasm control asset has unexpected bytes/);

    const contaminatedBaselineApk = join(root, "contaminated-baseline.apk");
    writeApk(contaminatedBaselineApk, { instrumented: false, includeControl: true });
    throws(() => verifyMobileApkPair(proofApk, contaminatedBaselineApk, fixture, derivedPlayers), /proof-only raw-Wasm control/);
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
    "tools/mobile/host-audio-proof-instrumentation.mjs",
    "tools/mobile/player-bundle.mjs",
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
  const playerProofOriginal = join(appDist, "player-mobile.original.js");
  const player = join(appDist, "player-mobile.js");
  writeFileSync(proofPackage, Buffer.from("small proof build fixture"));
  writeFileSync(`${proofPackage}.json`, JSON.stringify({ file: "demo.tpk" }));
  try {
    runIsolatedMobileBuild(isolatedRoot, buildScript, proofPackage, true);
    deepEqual(readFileSync(rawWasm), Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]));
    match(readFileSync(manifest, "utf8"), /"artifact": "instrumented-test-only"/);
    const instrumentedBundle = readFileSync(player, "utf8");
    match(instrumentedBundle, /__tkrMobileHostAudioProof/);
    match(instrumentedBundle, /tagPrepared/);
    match(instrumentedBundle, /mobileProofRequestId/);
    const originalBundle = readFileSync(playerProofOriginal);
    deepEqual(originalBundle.includes(Buffer.from("__tkrMobileHostAudioProof")), false);
    equal(JSON.parse(readFileSync(manifest, "utf8")).playerOriginalSha256, sha(originalBundle));
    runIsolatedMobileBuild(isolatedRoot, buildScript, proofPackage, false);
    deepEqual(existsSync(rawWasm), false);
    deepEqual(existsSync(manifest), false);
    deepEqual(existsSync(playerProofOriginal), false);
    const ordinaryBundle = readFileSync(player, "utf8");
    doesNotMatch(ordinaryBundle, /__tkrMobileHostAudioProof/);
    doesNotMatch(ordinaryBundle, /mobileProofRequestId/);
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
      this.deferDecodes = false;
      this.pendingDecodes = [];
    }
    decodeAudioData(input) {
      this.lastDecodeInput = input;
      structuredClone(input, { transfer: [input] });
      if (this.deferDecodes) return new Promise((resolve) => this.pendingDecodes.push(resolve));
      return Promise.resolve({ decoded: true });
    }
    addEventListener() {}

    createGain() {
      return { gain: { value: 0, setValueAtTime() {} }, connect() {}, disconnect() {} };
    }

    createAnalyser() {
      return { fftSize: 0, getFloatTimeDomainData(samples) { samples.fill(0); }, connect() {} };
    }
  }
  class NativeOfflineAudioContext {
    constructor() {
      this.pendingDecodes = [];
    }
    decodeAudioData(input) {
      structuredClone(input, { transfer: [input] });
      return new Promise((resolve) => this.pendingDecodes.push(resolve));
    }
  }

  class NativeAudioWorkletNode {
    constructor(context) {
      this.context = context;
      const listeners = new Map();
      this.port = {
        sent: [],
        addEventListener(type, listener) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(listener);
        },
        postMessage(message) {
          this.sent.push(message);
        },
        dispatch(data) {
          for (const listener of listeners.get("message") ?? []) listener({ data });
        },
        start() {},
      };
    }

    connect(destination) {
      return destination;
    }

    disconnect() {}
  }
  const fakeWindow = { AudioContext: NativeAudioContext, OfflineAudioContext: NativeOfflineAudioContext,
    AudioWorkletNode: NativeAudioWorkletNode };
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
  const initScriptGlobals = { window: fakeWindow, crypto: webcrypto, Uint8Array, ArrayBuffer };
  runInNewContext(`(${initScripts[1][0].toString()})()`, initScriptGlobals);
  runInNewContext(`(${initScripts[2][0].toString()})(${JSON.stringify(ASSET.toLowerCase())})`, initScriptGlobals);
  const firstContext = new fakeWindow.AudioContext();
  const relaunchedContext = new fakeWindow.AudioContext();
  equal(fakeWindow.__tkrMobileAudioContexts.size, 2);
  equal(fakeWindow.__tkrMobileAudioContexts.get(1), firstContext);
  equal(fakeWindow.__tkrMobileAudioContexts.get(2), relaunchedContext);
  const first = new fakeWindow.AudioWorkletNode(firstContext, "tkr-pcm-processor");
  const decoderBytes = Uint8Array.of(0, 1, 2, 255);
  const expectedDecoderInput = { byteLength: decoderBytes.byteLength, sha256: sha(decoderBytes) };
  const requestId = fakeWindow.__tkrMobileHostAudioProof.begin(firstContext, { asset: "Media/host-test.ogg", voice: 21 });
  firstContext.__tkrMobileActiveHostAudioRequestId = requestId;
  const decoderInput = decoderBytes.buffer;
  const decoded = await firstContext.decodeAudioData(decoderInput);
  deepEqual(decoded, { decoded: true });
  equal(decoderInput.byteLength, 0, "the native decoder detached its input to exercise the snapshot race");
  await Promise.all(fakeWindow.__tkrMobileHostAudioDecodeTasks);
  deepEqual(JSON.parse(JSON.stringify(fakeWindow.__tkrMobileHostAudioDecodeInputs)), [{
    requestId,
    nodeIdentity: first.__tkrMobileProofNodeIdentity,
    contextId: 1,
    seq: 3,
    asset: "media/host-test.ogg",
    voice: 21,
    byteLength: expectedDecoderInput.byteLength,
    sha256: expectedDecoderInput.sha256,
  }]);

  const crossContextNode = new fakeWindow.AudioWorkletNode(relaunchedContext, "tkr-pcm-processor");
  relaunchedContext.deferDecodes = true;
  const loadA = { asset: "Media/host-test.ogg", voice: 31 };
  const loadB = { asset: "Media/host-test.ogg", voice: 32 };
  const requestA = fakeWindow.__tkrMobileHostAudioProof.begin(firstContext, loadA);
  const requestB = fakeWindow.__tkrMobileHostAudioProof.begin(relaunchedContext, loadB);
  const offlineContext = new fakeWindow.OfflineAudioContext();
  fakeWindow.__tkrMobileActiveHostAudioRequestId = requestA;
  const inputA = Uint8Array.of(17, 18, 19).buffer;
  const pendingA = offlineContext.decodeAudioData(inputA);
  delete fakeWindow.__tkrMobileActiveHostAudioRequestId;
  relaunchedContext.__tkrMobileActiveHostAudioRequestId = requestB;
  const inputB = Uint8Array.of(27, 28, 29, 30).buffer;
  const pendingB = relaunchedContext.decodeAudioData(inputB);
  delete relaunchedContext.__tkrMobileActiveHostAudioRequestId;
  equal(offlineContext.pendingDecodes.length, 1);
  equal(relaunchedContext.pendingDecodes.length, 1);
  relaunchedContext.pendingDecodes[0]({ decoded: "B" });
  offlineContext.pendingDecodes[0]({ decoded: "A" });
  const [decodedA, decodedB] = await Promise.all([pendingA, pendingB]);
  equal(decodedA.decoded, "A");
  equal(decodedB.decoded, "B");
  equal(inputA.byteLength, 0);
  equal(inputB.byteLength, 0);
  const preparedA = { prepared: "A", lengthTicks: 120 };
  const preparedB = { prepared: "B", lengthTicks: 120 };
  fakeWindow.__tkrMobileHostAudioProof.tagPrepared(decodedA, preparedA);
  fakeWindow.__tkrMobileHostAudioProof.tagPrepared(decodedB, preparedB);
  equal(fakeWindow.__tkrMobileHostAudioProof.prepared(firstContext, loadA, preparedA, requestA), requestA);
  equal(fakeWindow.__tkrMobileHostAudioProof.prepared(relaunchedContext, loadB, preparedB, requestB), requestB);
  await Promise.all(fakeWindow.__tkrMobileHostAudioDecodeTasks);
  const pairedInputs = fakeWindow.__tkrMobileHostAudioDecodeInputs.filter((record) =>
    record.requestId === requestA || record.requestId === requestB);
  deepEqual(JSON.parse(JSON.stringify(pairedInputs.map((record) =>
    [record.requestId, record.resultRequestId]))).sort(), [
    [requestA, requestA], [requestB, requestB],
  ].sort());
  const transmitted = { kind: "prepared", message: loadB, prepared: { channels: 1,
    samples: Float32Array.of(0.25), outputRateHz: 48_000 }, lengthTicks: 120, mobileProofRequestId: requestB };
  crossContextNode.port.postMessage(transmitted);
  equal(crossContextNode.port.sent.find((message) => message.kind === "prepared").mobileProofRequestId, requestB);
  equal(fakeWindow.__tkrMobileHostAudioProof.prepared(firstContext, loadA, preparedB, requestA), null,
    "out-of-order decode results keep their original request identities");
  equal(fakeWindow.__tkrMobileHostAudioProof.prepared(relaunchedContext, loadA, preparedA, requestA), null,
    "a prepared result from another AudioContext cannot satisfy the original request");
  equal(fakeWindow.__tkrMobileHostAudioProofFailures.length, 2);

  // The instrumented sink publishes its request both on its own live context and page-globally. A decode that actually
  // runs on a different live AudioContext must not borrow that request through the page-global fallback.
  const loadC = { asset: "Media/host-test.ogg", voice: 41 };
  const requestC = fakeWindow.__tkrMobileHostAudioProof.begin(firstContext, loadC);
  firstContext.__tkrMobileActiveHostAudioRequestId = requestC;
  fakeWindow.__tkrMobileActiveHostAudioRequestId = requestC;
  relaunchedContext.deferDecodes = true;
  const inputsBeforeWrongContext = fakeWindow.__tkrMobileHostAudioDecodeInputs.length;
  const pendingWrongContext = relaunchedContext.decodeAudioData(Uint8Array.of(51, 52, 53).buffer);
  delete firstContext.__tkrMobileActiveHostAudioRequestId;
  delete fakeWindow.__tkrMobileActiveHostAudioRequestId;
  relaunchedContext.pendingDecodes.at(-1)({ decoded: "C on the wrong live context" });
  const wrongContextDecoded = await pendingWrongContext;
  await Promise.all(fakeWindow.__tkrMobileHostAudioDecodeTasks);
  equal(fakeWindow.__tkrMobileHostAudioDecodeInputs.length, inputsBeforeWrongContext,
    "a wrong-live-context decode records no input for the selected request");
  const preparedWrongContext = { prepared: "C", lengthTicks: 120 };
  fakeWindow.__tkrMobileHostAudioProof.tagPrepared(wrongContextDecoded, preparedWrongContext);
  equal(fakeWindow.__tkrMobileHostAudioProof.prepared(firstContext, loadC, preparedWrongContext, requestC), null,
    "a result decoded on the wrong live AudioContext cannot satisfy the selected request");
  equal(fakeWindow.__tkrMobileHostAudioProofFailures.length, 3);
  // The same page-global request still attributes the host decoder's OfflineAudioContext path.
  fakeWindow.__tkrMobileActiveHostAudioRequestId = requestC;
  const offlineC = new fakeWindow.OfflineAudioContext();
  const pendingOfflineC = offlineC.decodeAudioData(Uint8Array.of(61, 62).buffer);
  delete fakeWindow.__tkrMobileActiveHostAudioRequestId;
  offlineC.pendingDecodes[0]({ decoded: "C offline" });
  const offlineDecodedC = await pendingOfflineC;
  const preparedOfflineC = { prepared: "C offline", lengthTicks: 120 };
  fakeWindow.__tkrMobileHostAudioProof.tagPrepared(offlineDecodedC, preparedOfflineC);
  equal(fakeWindow.__tkrMobileHostAudioProof.prepared(firstContext, loadC, preparedOfflineC, requestC), requestC);
  const firstTap = fakeWindow.__tkrMobileOutputTaps.get(first.__tkrMobileProofNodeIdentity);
  first.connect(firstContext.destination);
  first.port.postMessage({ kind: "load", asset: ASSET, voice: 21, data: new Uint8Array([1]) });
  first.port.postMessage({ kind: "play", voice: 21 });
  equal(fakeWindow.__tkrMobilePendingCuePlay, true);
  const playOrder = fakeWindow.__tkrMobileOutputRecords.find((record) => record.direction === "out" && record.kind === "play").seq;
  fakeWindow.__tkrMobileReleaseFixtureCue();
  first.port.dispatch({ kind: "tkr.proof.play-ack", voice: 21, requestOrder: playOrder,
    nodeIdentity: first.__tkrMobileProofNodeIdentity });
  const acknowledgement = fakeWindow.__tkrMobileFixtureCuePlayAcknowledgement;
  equal(acknowledgement.kind, "tkr.proof.play-ack");
  equal(fakeWindow.__tkrMobileAudioNodes.get(acknowledgement.nodeIdentity).context, firstContext);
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
