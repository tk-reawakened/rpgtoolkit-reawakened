function requireEvidence(condition, detail) {
  if (!condition) throw new Error(`desktop production audio evidence ${detail}`);
}

export function assertDesktopAudioEvidence(evidence, expected) {
  requireEvidence(evidence !== null && typeof evidence === "object", "is missing");
  requireEvidence(evidence.bank !== null && typeof evidence.bank === "object", "has no worklet-received bank bytes");
  requireEvidence(evidence.bank.unknownBytes === false && evidence.bank.byteLength > 0
    && evidence.bank.sha256 === expected.bankSha256 && evidence.bank.bankSha === expected.bankSha256,
  "does not match the exact expected bank bytes");
  requireEvidence(evidence.acceptedBank?.bank?.id === expected.bankAsset
    && evidence.acceptedBank.installed === true && evidence.acceptedBank.requestOrder === evidence.bank.requestOrder
    && evidence.bank.requestOrder < evidence.acceptedBank.order
    && evidence.acceptedBank.order < evidence.midi?.requestOrder,
  "was not accepted from the matching production worklet request before the MIDI load");
  requireEvidence(evidence.midi !== null && typeof evidence.midi === "object"
    && evidence.midi.unknownBytes === false && evidence.midi.byteLength > 0
    && evidence.midi.sha256 === expected.midiSha256 && evidence.midi.asset === expected.midiAsset
    && evidence.midi.track === "music" && evidence.midi.lengthTicks >= 120
    && evidence.ready?.voice === evidence.midi.voice && evidence.ready.lengthTicks >= 120
    && evidence.ready.requestOrder === evidence.midi.requestOrder && evidence.midi.requestOrder < evidence.ready.order,
  "does not match the exact ready 120-tick music MIDI request");
  requireEvidence(Number.isInteger(evidence.midi.voice) && evidence.play?.voice === evidence.midi.voice
    && Number.isFinite(evidence.play.volume) && evidence.play.volume > 0
    && evidence.play.cue === evidence.gameCue?.cueId && Number.isInteger(evidence.gameCue?.voice)
    && evidence.gameCue.track === "music" && evidence.gameCue.asset === expected.midiAsset
    && evidence.play.track === "music" && evidence.play.asset === expected.midiAsset && evidence.play.loop === true
    && evidence.ordered === true && evidence.sameGameMusic === true && evidence.play.order > evidence.ready.order,
  "did not bind the music game cue to the worklet's selected MIDI voice by cue identity after ready");
  requireEvidence(Number.isSafeInteger(evidence.output?.frames) && evidence.output.frames >= evidence.output.sampleRate * 3
    && evidence.output.complete === true && evidence.output.contiguous === true && evidence.output.noCompetingVoice === true
    && Number.isFinite(evidence.output?.peak) && evidence.output.peak > 1e-5
    && Number.isFinite(evidence.output.rms) && evidence.output.rms > 1e-6
    && typeof evidence.output.pcmSha256 === "string" && /^[a-f0-9]{64}$/.test(evidence.output.pcmSha256),
  "has no full contiguous fixture-specific active render-window fingerprint");
  requireEvidence(typeof evidence.pairedPcmSha256 === "string" && evidence.pairedPcmSha256 !== evidence.output.pcmSha256,
    "did not distinguish the paired SF2/SF3 PCM output");
  requireEvidence(evidence.alignedWindows === true && evidence.recovered?.voice === evidence.midi.voice
    && evidence.recovered.volume === evidence.play.volume && evidence.recovered.complete === true
    && evidence.recovered.contiguous === true && evidence.recovered.noCompetingVoice === true
    && evidence.recovered.frames === evidence.output.frames && evidence.recovered.rms > evidence.output.rms * 0.5,
  "did not recover selected-voice PCM over a matching full render window");
  requireEvidence(evidence.muted?.voice === evidence.midi.voice && evidence.muted.volume === 0
    && evidence.muted.complete === true && evidence.muted.contiguous === true && evidence.muted.noCompetingVoice === true
    && evidence.muted.frames === evidence.output.frames
    && Number.isFinite(evidence.muted.baselineRms) && evidence.muted.baselineRms > 1e-6
    && Number.isFinite(evidence.muted.rms) && evidence.muted.rms < evidence.muted.baselineRms * 0.05,
  "mute negative control did not silence the selected voice across a complete aligned render window");
  return true;
}
