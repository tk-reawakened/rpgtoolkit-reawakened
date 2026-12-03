function requireEvidence(condition, detail) {
  if (!condition) throw new Error(`desktop production audio evidence ${detail}`);
}
export function audioWindowDistance(left, right) {
  if (!Array.isArray(left.normalizedRmsProfile) || left.normalizedRmsProfile.length === 0
    || left.normalizedRmsProfile.length !== right.normalizedRmsProfile?.length
    || !(left.rms > 0) || !(right.rms > 0)) return Number.POSITIVE_INFINITY;
  let profileError = 0;
  for (let index = 0; index < left.normalizedRmsProfile.length; index += 1) {
    const difference = left.normalizedRmsProfile[index] - right.normalizedRmsProfile[index];
    profileError += difference * difference;
  }
  const profileDistance = Math.sqrt(profileError / left.normalizedRmsProfile.length);
  return Math.hypot(Math.log(left.rms / right.rms), profileDistance);
}


export function assertDesktopAudioEvidence(evidence, expected) {
  requireEvidence(evidence !== null && typeof evidence === "object", "is missing");
  requireEvidence(evidence.bank !== null && typeof evidence.bank === "object", "has no worklet-received bank bytes");
  requireEvidence(evidence.bank.unknownBytes === false && evidence.bank.byteLength > 0
    && evidence.bank.sha256 === expected.bankSha256 && evidence.bank.bankSha === expected.bankSha256,
  "does not match the exact expected bank bytes");
  requireEvidence(evidence.acceptedBank?.bank?.id === expected.bankAsset
    && evidence.acceptedBank.installed === true && evidence.acceptedBank.requestOrder === evidence.bank.requestOrder
    && evidence.bank.requestOrder < evidence.bank.order && evidence.bank.order < evidence.acceptedBank.order
    && evidence.acceptedBank.order < evidence.midi?.requestOrder,
  "was not accepted from the matching production worklet request before the MIDI load");
  requireEvidence(evidence.midi !== null && typeof evidence.midi === "object"
    && evidence.midi.unknownBytes === false && evidence.midi.byteLength > 0
    && evidence.midi.sha256 === expected.midiSha256 && evidence.midi.asset === expected.midiAsset
    && evidence.midi.track === "music" && evidence.midi.lengthTicks >= 120
    && evidence.midi.bankAtLoad?.id === expected.bankAsset
    && evidence.midi.bankRequestOrderAtLoad === evidence.bank.requestOrder
    && evidence.midi.bankShaAtLoad === expected.bankSha256 && evidence.midi.bankBytesMatchRequestAtLoad === true
    && evidence.ready?.voice === evidence.midi.voice && evidence.ready.lengthTicks >= 120
    && evidence.ready.requestOrder === evidence.midi.requestOrder
    && evidence.midi.requestOrder < evidence.midi.order && evidence.midi.order < evidence.ready.order,
  "does not match the exact ready music MIDI request bound to the accepted bank bytes at load time");
  requireEvidence(Number.isInteger(evidence.midi.voice) && evidence.play?.voice === evidence.midi.voice
    && Number.isFinite(evidence.play.positionTicks) && evidence.play.positionTicks >= 0
    && Number.isFinite(evidence.play.volume) && evidence.play.volume > 0
    && evidence.play.cue === evidence.gameCue?.cueId && Number.isInteger(evidence.gameCue?.voice)
    && evidence.gameCue.track === "music" && evidence.gameCue.asset === expected.midiAsset
    && evidence.play.track === "music" && evidence.play.asset === expected.midiAsset && evidence.play.loop === true
    && evidence.ordered === true && evidence.sameGameMusic === true && evidence.play.order > evidence.ready.order,
  "did not bind the music game cue to the worklet's selected MIDI voice by cue identity after ready");
  const sampleRate = evidence.output?.sampleRate;
  const loopFrames = Number.isSafeInteger(sampleRate)
    ? Math.floor((evidence.midi.lengthTicks * sampleRate + 30) / 60) : 0;
  const phaseOffsetFrames = Number.isSafeInteger(sampleRate) && loopFrames > 0
    ? Math.floor(evidence.play.positionTicks * sampleRate / 60) % loopFrames : -1;
  requireEvidence(Number.isSafeInteger(sampleRate) && sampleRate > 0
    && Number.isSafeInteger(evidence.output.channelCount) && evidence.output.channelCount > 0
    && Number.isSafeInteger(loopFrames) && loopFrames > 0 && evidence.output.frames === loopFrames
    && evidence.output.loopFrames === loopFrames && Number.isSafeInteger(evidence.output.phaseOriginFrame)
    && Number.isSafeInteger(evidence.output.phaseOffsetFrames) && evidence.output.phaseOffsetFrames === phaseOffsetFrames
    && Number.isSafeInteger(evidence.output.startFrame) && evidence.output.startFrame >= evidence.output.phaseOriginFrame
    && Number.isSafeInteger(evidence.output.endFrame)
    && (evidence.output.startFrame - evidence.output.phaseOriginFrame + phaseOffsetFrames) % loopFrames === 0
    && evidence.output.endFrame - evidence.output.startFrame === loopFrames
    && evidence.output.complete === true && evidence.output.contiguous === true && evidence.output.noCompetingVoice === true
    && Number.isFinite(evidence.output?.peak) && evidence.output.peak > 1e-5
    && Number.isFinite(evidence.output.rms) && evidence.output.rms > 1e-6
    && typeof evidence.output.pcmSha256 === "string" && /^[a-f0-9]{64}$/.test(evidence.output.pcmSha256),
  "has no complete phase-aligned fixture-specific MIDI-loop render-window fingerprint");
  requireEvidence(typeof evidence.pairedPcmSha256 === "string" && evidence.pairedPcmSha256 !== evidence.output.pcmSha256,
    "did not distinguish the paired SF2/SF3 PCM output");
  requireEvidence(Number.isFinite(expected.sameBankPcmDistance) && expected.sameBankPcmDistance >= 0
    && expected.sameBankPcmDistance <= 0.25
    && Number.isFinite(expected.pairedPcmDistance)
    && expected.pairedPcmDistance > Math.max(0.1, expected.sameBankPcmDistance * 3),
  "does not bound same-bank PCM variation below the paired SF3/SF2 distinction");
  requireEvidence(evidence.alignedWindows === true && evidence.recovered?.voice === evidence.midi.voice
    && evidence.recovered.volume === evidence.play.volume && evidence.recovered.complete === true
    && evidence.recovered.contiguous === true && evidence.recovered.noCompetingVoice === true
    && evidence.recovered.loopFrames === loopFrames && evidence.recovered.frames === loopFrames
    && Number.isSafeInteger(evidence.recovered.phaseOriginFrame)
    && evidence.recovered.phaseOriginFrame === evidence.output.phaseOriginFrame
    && evidence.recovered.phaseOffsetFrames === phaseOffsetFrames
    && Number.isSafeInteger(evidence.recovered.startFrame) && evidence.recovered.startFrame >= evidence.recovered.phaseOriginFrame
    && Number.isSafeInteger(evidence.recovered.endFrame)
    && (evidence.recovered.startFrame - evidence.recovered.phaseOriginFrame + phaseOffsetFrames) % loopFrames === 0
    && evidence.recovered.endFrame - evidence.recovered.startFrame === loopFrames
    && evidence.recovered.rms > evidence.output.rms * 0.5,
  "did not recover selected-voice PCM over a phase-aligned full MIDI loop");
  requireEvidence(evidence.muted?.voice === evidence.midi.voice && evidence.muted.volume === 0
    && evidence.muted.complete === true && evidence.muted.contiguous === true && evidence.muted.noCompetingVoice === true
    && evidence.muted.loopFrames === loopFrames && evidence.muted.frames === loopFrames
    && Number.isSafeInteger(evidence.muted.phaseOriginFrame)
    && evidence.muted.phaseOriginFrame === evidence.output.phaseOriginFrame
    && evidence.muted.phaseOffsetFrames === phaseOffsetFrames
    && Number.isSafeInteger(evidence.muted.startFrame) && evidence.muted.startFrame >= evidence.muted.phaseOriginFrame
    && Number.isSafeInteger(evidence.muted.endFrame)
    && (evidence.muted.startFrame - evidence.muted.phaseOriginFrame + phaseOffsetFrames) % loopFrames === 0
    && evidence.muted.endFrame - evidence.muted.startFrame === loopFrames
    && Number.isFinite(evidence.muted.baselineRms) && evidence.muted.baselineRms > 1e-6
    && Number.isFinite(evidence.muted.rms) && evidence.muted.rms < evidence.muted.baselineRms * 0.05,
  "mute negative control did not silence the selected voice across a phase-aligned full MIDI loop");
  return true;
}
