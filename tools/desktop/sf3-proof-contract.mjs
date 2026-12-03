function requireEvidence(condition, detail) {
  if (!condition) throw new Error(`desktop production audio evidence ${detail}`);
}

export function assertDesktopAudioEvidence(evidence, expected) {
  requireEvidence(evidence !== null && typeof evidence === "object", "is missing");
  requireEvidence(evidence.bank !== null && typeof evidence.bank === "object", "has no worklet-received bank bytes");
  requireEvidence(evidence.bank.unknownBytes === false && evidence.bank.byteLength > 0
    && evidence.bank.sha256 === expected.bankSha256 && evidence.bank.bankSha === expected.bankSha256,
  "does not match the exact expected bank bytes");
  requireEvidence(evidence.bank.bank?.id === expected.bankAsset, "was received under the wrong bank identity");
  requireEvidence(evidence.acceptedBank?.bank?.id === expected.bankAsset, "was not accepted by the production worklet");
  requireEvidence(evidence.midi !== null && typeof evidence.midi === "object"
    && evidence.midi.unknownBytes === false && evidence.midi.byteLength > 0
    && evidence.midi.sha256 === expected.midiSha256 && evidence.midi.asset === expected.midiAsset,
  "does not match the exact expected MIDI bytes");
  requireEvidence(Number.isInteger(evidence.midi.voice) && evidence.play?.voice === evidence.midi.voice
    && Number.isFinite(evidence.play.volume) && evidence.play.volume > 0,
  "did not play the selected MIDI voice");
  requireEvidence(Number.isFinite(evidence.output?.peak) && evidence.output.peak > 1e-5
    && Number.isFinite(evidence.output.rms) && evidence.output.rms > 1e-6
    && typeof evidence.output.pcmSha256 === "string" && /^[a-f0-9]{64}$/.test(evidence.output.pcmSha256),
  "has no fixture-specific non-silent PCM fingerprint");
  requireEvidence(typeof evidence.pairedPcmSha256 === "string" && evidence.pairedPcmSha256 !== evidence.output.pcmSha256,
    "did not distinguish the paired SF2/SF3 PCM output");
  requireEvidence(evidence.muted?.voice === evidence.midi.voice && evidence.muted.volume === 0
    && Number.isFinite(evidence.muted?.baselineRms) && evidence.muted.baselineRms > 1e-6
    && Number.isFinite(evidence.muted.rms) && evidence.muted.rms < evidence.muted.baselineRms * 0.95,
  "mute negative control did not materially reduce PCM from the selected active voice");
  return true;
}
