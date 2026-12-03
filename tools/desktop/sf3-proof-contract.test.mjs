import assert from "node:assert/strict";
import { test } from "node:test";
import { assertDesktopAudioEvidence } from "./sf3-proof-contract.mjs";

const hash = (char) => char.repeat(64);
const evidence = () => ({
  bank: { bank: { id: "media/game.sf2" }, bankSha: hash("a"), byteLength: 8, sha256: hash("a"), unknownBytes: false },
  acceptedBank: { bank: { id: "media/game.sf2" } },
  midi: { asset: "media/vip - title2.mid", voice: 7, byteLength: 8, sha256: hash("b"), unknownBytes: false },
  play: { voice: 7, volume: 1 },
  output: { peak: 0.1, rms: 0.01, pcmSha256: hash("c") },
  pairedPcmSha256: hash("d"),
  muted: { baselineRms: 0.01, rms: 0, voice: 7, volume: 0 },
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
