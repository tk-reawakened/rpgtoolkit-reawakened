import { deepEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { classifyCueCapture, selectExactCue, selectShippedWorkletLoads, verifyInstrumentedWorklet } from "../native-audio-proof.mjs";

const BANK = "a".repeat(64);
const MIDI = "b".repeat(64);
const ASSET = "media/test.mid";
const expected = { expectedBankSha256: BANK, expectedMidiSha256: MIDI, expectedMidiAsset: ASSET };

const records = ({ bankSha = BANK, midiSha256 = MIDI, readyAfterLoad = true, processorId = 1 } = {}) => [
  { processorId, seq: 1, direction: "out", kind: "setBank", bankSha, atEpochMs: 10 },
  { processorId, seq: 2, direction: "out", kind: "load", asset: ASSET, midiSha256, voice: 1, track: "music", atEpochMs: 20 },
  { processorId, seq: 3, direction: "in", kind: "ready", voice: 1, lengthTicks: 120, atEpochMs: 30 },
  { processorId, seq: readyAfterLoad ? 5 : 1, direction: "out", kind: "play", voice: 1, cue: 3, loop: true, atEpochMs: 40 },
];

test("selects the exact fixture cue under the expected SF3 bank", () => {
  deepEqual(selectExactCue(records(), expected), {
    processorId: 1,
    midiAsset: ASSET,
    midiSha256: MIDI,
    voice: 1,
    track: "music",
    loop: true,
    bankId: null,
    bankSha256: BANK,
    bankBytesSha256: BANK,
    bankAcceptedOrder: null,
    midiLoadOrder: 2,
    workletReadyOrder: 3,
    playOrder: 5,
    playedAtEpochMs: 40,
  });
});

test("rejects a cue sent while a different bank is active", () => {
  throws(() => selectExactCue(records({ bankSha: "c".repeat(64) }), expected), /did not send the exact fixture MIDI cue/);
});

test("rejects a cue whose MIDI bytes are not the fixture", () => {
  throws(() => selectExactCue(records({ midiSha256: "d".repeat(64) }), expected), /did not send the exact fixture MIDI cue/);
});

test("requires the worklet to report the voice ready before the play is released", () => {
  throws(() => selectExactCue(records({ readyAfterLoad: false }), expected), /did not send the exact fixture MIDI cue/);
});

test("does not borrow another processor's matching load", () => {
  const mixed = [
    ...records({ processorId: 1 }).slice(0, 2),
    ...records({ processorId: 2 }).slice(2),
  ];
  throws(() => selectExactCue(mixed, expected), /did not send the exact fixture MIDI cue/);
});

test("matches the shipped worklet recorded as a root-relative URL", () => {
  deepEqual(selectShippedWorkletLoads([
    { url: "/apps/mobile/audio-worklet.js", error: null },
    { url: "https://localhost/apps/mobile/audio-worklet.js", error: null },
    { url: "/apps/browser/audio-worklet.js", error: null },
    { url: "blob:https://localhost/abc", error: "AbortError" },
    { url: "::not a url::", error: null },
  ]), [
    { url: "/apps/mobile/audio-worklet.js", error: null },
    { url: "https://localhost/apps/mobile/audio-worklet.js", error: null },
  ]);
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
const prefix = Buffer.from('(function provenance(){})("worklet");\n');
const production = Buffer.from("registerProcessor('tkr-pcm-processor', class extends AudioWorkletProcessor { process(){return true;} });\n");
const instrumented = Buffer.concat([prefix, production]);
const manifestFor = () => ({
  prefixBytes: prefix.length,
  unmodifiedSha256: sha(production),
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
