const ENERGY_FLOOR = 0.0001;

/** The desktop probe and its tests share this exact acceptance gate. */
export function evaluateSf2Playback({ pageDecoderPending, playback }) {
  const failures = [];
  if (pageDecoderPending !== undefined && pageDecoderPending !== null && pageDecoderPending !== true) {
    failures.push("page-decoder-not-pending");
  }
  if (playback === null || typeof playback !== "object") {
    failures.push("missing-playback-measurement");
    return { ok: false, failures };
  }
  if (playback.ready !== "ready") failures.push("sf2-voice-not-ready");
  if (!(Number.isFinite(playback.beforeFailureEnergy) && playback.beforeFailureEnergy > ENERGY_FLOOR)) {
    failures.push("baseline-pcm-silent");
  }
  if (!(Number.isFinite(playback.firstWindowEnergy) && playback.firstWindowEnergy > ENERGY_FLOOR)) {
    failures.push("first-window-pcm-silent");
  }
  if (playback.firstWindowFrames !== 24_000) failures.push("first-window-length-mismatch");
  if (!(Number.isFinite(playback.energy) && playback.energy > ENERGY_FLOOR)) failures.push("capture-pcm-silent");
  if (!(Number.isFinite(playback.sampleRate) && playback.sampleRate > 0
    && Number.isFinite(playback.captureFrames) && playback.captureFrames >= playback.sampleRate * 3)) {
    failures.push("capture-shorter-than-three-seconds");
  }
  const quantum = playback.renderQuantumSize;
  const playFrame = playback.playHandledFrame;
  if (!(Number.isFinite(playback.meterArmedFrame) && Number.isFinite(playFrame)
    && playback.meterArmedFrame <= playFrame && playback.capturePlayFrame === playFrame)) {
    failures.push("worklet-play-ack-missing-or-misordered");
  }
  if (!(Number.isFinite(playback.playToCaptureFrames) && playback.playToCaptureFrames >= 0
    && Number.isFinite(quantum) && quantum > 0 && playback.playToCaptureFrames <= quantum)) {
    failures.push("capture-not-armed-at-worklet-play-marker");
  }
  const firstNonzeroFrame = playback.firstNonzero?.frame;
  if (!(Number.isFinite(firstNonzeroFrame) && Number.isFinite(playFrame)
    && firstNonzeroFrame >= playFrame && firstNonzeroFrame - playFrame <= quantum * 2)) {
    failures.push("sf2-pcm-onset-missing-or-late");
  }
  if (playback.workletDecoderFailure?.code !== "audio.decoder-unavailable") {
    failures.push("decoder-failure-not-visible");
  }
  return { ok: failures.length === 0, failures };
}
