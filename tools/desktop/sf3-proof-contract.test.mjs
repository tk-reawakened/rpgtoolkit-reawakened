import assert from "node:assert/strict";
import { test } from "node:test";
import { assertDesktopAudioEvidence } from "./sf3-proof-contract.mjs";

const hash = (char) => char.repeat(64);
const evidence = () => ({
  bank: { bank: { id: "media/game.sf2" }, bankSha: hash("a"), byteLength: 8, sha256: hash("a"), unknownBytes: false,
    requestOrder: 1 },
  acceptedBank: { bank: { id: "media/game.sf2" }, installed: true, requestOrder: 1, order: 2 },
  midi: { asset: "media/vip - title2.mid", voice: 7, track: "music", byteLength: 8, sha256: hash("b"), unknownBytes: false,
    requestOrder: 3, lengthTicks: 120 },
  ready: { voice: 7, lengthTicks: 120, requestOrder: 3, order: 4 },
  gameCue: { cueId: 12, voice: 0, track: "music", asset: "media/vip - title2.mid" },
  ordered: true,
  sameGameMusic: true,
  play: { voice: 7, cue: 12, track: "music", asset: "media/vip - title2.mid", loop: true, volume: 1, order: 5 },
  output: { peak: 0.1, rms: 0.01, pcmSha256: hash("c"), frames: 144_000, sampleRate: 48_000,
    complete: true, contiguous: true, noCompetingVoice: true },
  pairedPcmSha256: hash("d"),
  alignedWindows: true,
  muted: { baselineRms: 0.01, rms: 0, voice: 7, volume: 0, frames: 144_000,
    complete: true, contiguous: true, noCompetingVoice: true },
  recovered: { voice: 7, volume: 1, rms: 0.01, frames: 144_000, complete: true, contiguous: true, noCompetingVoice: true },
});
const expected = { bankAsset: "media/game.sf2", bankSha256: hash("a"), midiAsset: "media/vip - title2.mid", midiSha256: hash("b") };

test("desktop production evidence accepts exact bank, selected MIDI voice and fixture PCM", () => {
  assert.equal(assertDesktopAudioEvidence(evidence(), expected), true);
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
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /full contiguous fixture-specific active render-window/);
});


test("desktop production evidence rejects loading the MIDI before bank acceptance", () => {
  const proof = evidence();
  proof.acceptedBank.order = proof.midi.requestOrder;
  assert.throws(() => assertDesktopAudioEvidence(proof, expected), /before the MIDI load/);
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
