import assert from "node:assert/strict";
import { test } from "node:test";
import { assertDesktopAudioEvidence, audioWindowDistance } from "./sf3-proof-contract.mjs";

const hash = (char) => char.repeat(64);
const evidence = () => ({
  bank: { bank: { id: "media/game.sf2" }, bankSha: hash("a"), byteLength: 8, sha256: hash("a"), unknownBytes: false,
    requestOrder: 1, order: 2 },
  acceptedBank: { bank: { id: "media/game.sf2" }, installed: true, requestOrder: 1, order: 3 },
  midi: { asset: "media/vip - title2.mid", voice: 7, track: "music", byteLength: 8, sha256: hash("b"), unknownBytes: false,
    requestOrder: 4, order: 5, bankAtLoad: { id: "media/game.sf2" }, bankRequestOrderAtLoad: 1, bankShaAtLoad: hash("a"),
    bankBytesMatchRequestAtLoad: true, lengthTicks: 120 },
  ready: { voice: 7, lengthTicks: 120, requestOrder: 4, order: 6 },
  gameCue: { cueId: 12, voice: 0, track: "music", asset: "media/vip - title2.mid" },
  ordered: true,
  sameGameMusic: true,
  play: { voice: 7, cue: 12, track: "music", asset: "media/vip - title2.mid", loop: true, volume: 1, order: 7, positionTicks: 0 },
  output: { peak: 0.1, rms: 0.01, pcmSha256: hash("c"), frames: 96_000, sampleRate: 48_000, channelCount: 2,
    startFrame: 96_000, endFrame: 192_000, phaseOriginFrame: 0, phaseOffsetFrames: 0, loopFrames: 96_000,
    normalizedRmsProfile: [1, 0], complete: true, contiguous: true, noCompetingVoice: true },
  pairedPcmSha256: hash("d"),
  alignedWindows: true,
  muted: { baselineRms: 0.01, rms: 0, voice: 7, volume: 0, frames: 96_000,
    startFrame: 192_000, endFrame: 288_000, phaseOriginFrame: 0, phaseOffsetFrames: 0, loopFrames: 96_000,
    complete: true, contiguous: true, noCompetingVoice: true },
  recovered: { voice: 7, volume: 1, rms: 0.01, frames: 96_000,
    startFrame: 288_000, endFrame: 384_000, phaseOriginFrame: 0, phaseOffsetFrames: 0, loopFrames: 96_000,
    complete: true, contiguous: true, noCompetingVoice: true },
});
const expected = {
  bankAsset: "media/game.sf2", bankSha256: hash("a"), midiAsset: "media/vip - title2.mid", midiSha256: hash("b"),
  sameBankPcmDistance: 0.01, pairedPcmDistance: 0.2,
};

test("desktop production evidence accepts exact bank, selected MIDI voice and fixture PCM", () => {
  assert.equal(assertDesktopAudioEvidence(evidence(), expected), true);
});

test("desktop production evidence aligns the same-bank loop across distinct nonzero play offsets", () => {
  const atPosition = (positionTicks, phaseOriginFrame) => {
    const proof = evidence();
    const loopFrames = proof.output.loopFrames;
    const phaseOffsetFrames = Math.floor(positionTicks * proof.output.sampleRate / 60) % loopFrames;
    const startFrame = phaseOriginFrame + (loopFrames - phaseOffsetFrames) % loopFrames;
    proof.play.positionTicks = positionTicks;
    for (const [index, window] of [proof.output, proof.muted, proof.recovered].entries()) {
      window.phaseOriginFrame = phaseOriginFrame;
      window.phaseOffsetFrames = phaseOffsetFrames;
      window.startFrame = startFrame + index * loopFrames;
      window.endFrame = window.startFrame + loopFrames;
    }
    assert.equal(assertDesktopAudioEvidence(proof, expected), true);
    return proof;
  };
  const first = atPosition(30, 11_200);
  const second = atPosition(60, 23_000);
  assert.equal(first.bank.sha256, second.bank.sha256);
  assert.equal(first.midi.sha256, second.midi.sha256);
  assert.equal(first.output.phaseOffsetFrames, 24_000);
  assert.equal(second.output.phaseOffsetFrames, 48_000);
  assert.equal(audioWindowDistance(first.output, second.output), 0);
});

test("desktop production evidence rejects a window aligned to wall frames but not the play source phase", () => {
  const proof = evidence();
  proof.play.positionTicks = 30;
  proof.output.phaseOffsetFrames = 24_000;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /phase-aligned fixture-specific MIDI-loop/);
});

test("desktop production evidence rejects a paired audio difference within same-bank control variation", () => {
  assert.throws(() => assertDesktopAudioEvidence(evidence(), { ...expected, pairedPcmDistance: 0.02 }),
    /bound same-bank PCM variation below the paired SF3\/SF2 distinction/);
});

test("desktop production evidence rejects a swapped bank", () => {
  assert.throws(() => assertDesktopAudioEvidence(evidence(), { ...expected, bankSha256: hash("e") }), /exact expected bank bytes/);
});

test("desktop production evidence rejects a missing bank", () => {
  const proof = evidence();
  proof.bank = null;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /no worklet-received bank bytes/);
});

test("desktop production evidence rejects PCM from a muted selected voice", () => {
  const proof = evidence();
  proof.muted.rms = proof.output.rms;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /mute negative control/);
});
test("desktop production evidence rejects a competing voice in measured windows", () => {
  const proof = evidence();
  proof.output.noCompetingVoice = false;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /complete phase-aligned fixture-specific MIDI-loop render-window/);
});


test("desktop production evidence rejects loading the MIDI before bank acceptance", () => {
  const proof = evidence();
  proof.acceptedBank.order = proof.midi.requestOrder;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /before the MIDI load/);
});

test("desktop production evidence rejects ready before the MIDI byte receipt", () => {
  const proof = evidence();
  proof.midi.order = proof.ready.order;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /exact ready music MIDI request/);
});
test("desktop production evidence rejects an unbound game cue or out-of-order playback", () => {
  const proof = evidence();
  proof.play.cue = 13;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /bind the music game cue/);
});
test("desktop production evidence requires a game-side voice even when worklet voice ids are distinct", () => {
  const proof = evidence();
  assert.equal(assertDesktopAudioEvidence(proof, expected), true);
  proof.gameCue.voice = null;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /cue identity after ready/);
});

test("desktop production evidence rejects incomplete or short render windows", () => {
  const proof = evidence();
  proof.recovered.frames = 12_288;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /recover selected-voice PCM/);
});
test("desktop production evidence rejects a MIDI load not bound to the accepted bank bytes", () => {
  const proof = evidence();
  proof.midi.bankBytesMatchRequestAtLoad = false;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /bound to the accepted bank bytes at load time/);
});

test("desktop production evidence rejects a non-phase-aligned partial MIDI window", () => {
  const proof = evidence();
  proof.output.startFrame += 1;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /phase-aligned fixture-specific MIDI-loop/);
});

test("desktop production evidence rejects active and recovered windows from different MIDI phases", () => {
  const proof = evidence();
  proof.recovered.phaseOriginFrame = 1;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /phase-aligned full MIDI loop/);
});
