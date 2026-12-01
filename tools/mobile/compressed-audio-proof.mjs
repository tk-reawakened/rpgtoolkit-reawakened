import {
  COMPRESSED_AUDIO_CUE_START_LATENCY_MARGIN_SECONDS,
  COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
  COMPRESSED_AUDIO_FIXTURES,
  COMPRESSED_AUDIO_LOOP_SECONDS,
  COMPRESSED_AUDIO_REQUIRED_REPEAT_COUNT,
  INVALID_AUDIO_ASSET,
} from "./compressed-audio-proof-package.mjs";

const sha256Pattern = /^[a-f0-9]{64}$/;
const assetKey = (asset) => String(asset).replaceAll("\\", "/").replace(/^\/+/, "").toLowerCase();

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

export function validateCompressedAudioFixtureManifest(compressedAudio) {
  requireCondition(compressedAudio !== null && typeof compressedAudio === "object", "compressed-audio fixture metadata is absent");
  const fixtures = compressedAudio.fixtures;
  requireCondition(Array.isArray(fixtures), "compressed-audio fixture list is absent");
  const byFormat = new Map();
  for (const fixture of fixtures) {
    requireCondition(fixture !== null && typeof fixture === "object" && typeof fixture.format === "string",
      `invalid compressed-audio fixture row: ${JSON.stringify(fixture)}`);
    requireCondition(!byFormat.has(fixture.format), `duplicate compressed-audio fixture row: ${fixture.format}`);
    byFormat.set(fixture.format, fixture);
  }
  const expectedFormats = new Set(COMPRESSED_AUDIO_FIXTURES.map(({ format }) => format));
  requireCondition(byFormat.size === expectedFormats.size, `compressed-audio fixture rows are incomplete: ${[...byFormat.keys()].join(", ")}`);
  for (const expected of COMPRESSED_AUDIO_FIXTURES) {
    const fixture = byFormat.get(expected.format);
    requireCondition(fixture !== undefined, `compressed-audio fixture row is missing: ${expected.format}`);
    requireCondition(assetKey(fixture.asset) === assetKey(`Media/${expected.file}`),
      `${expected.format} fixture asset mismatch: ${fixture.asset}`);
    requireCondition(sha256Pattern.test(fixture.sha256 ?? ""), `${expected.format} fixture SHA-256 is invalid`);
    requireCondition(Number.isSafeInteger(fixture.size) && fixture.size > 0, `${expected.format} fixture size is invalid`);
    requireCondition(fixture.expectedLengthTicks === COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
      `${expected.format} expected header length changed: ${fixture.expectedLengthTicks}`);
  }
  const invalid = compressedAudio.invalid;
  requireCondition(invalid !== null && typeof invalid === "object" && assetKey(invalid.asset) === assetKey(INVALID_AUDIO_ASSET),
    "invalid-media control fixture is missing or has the wrong asset path");
  requireCondition(sha256Pattern.test(invalid.sha256 ?? "") && Number.isSafeInteger(invalid.size) && invalid.size > 0,
    "invalid-media control identity is malformed");
  const sequence = compressedAudio.sequence;
  requireCondition(sequence?.fixtureCount === expectedFormats.size
    && sequence.expectedLengthTicks === COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS
    && sequence.requiredRepeatCount === COMPRESSED_AUDIO_REQUIRED_REPEAT_COUNT
    && sequence.cueStartLatencyMarginSeconds === COMPRESSED_AUDIO_CUE_START_LATENCY_MARGIN_SECONDS
    && sequence.perFixtureSeconds === COMPRESSED_AUDIO_LOOP_SECONDS
    && sequence.perFixtureSeconds >= (sequence.expectedLengthTicks / 60) * sequence.requiredRepeatCount
      + sequence.cueStartLatencyMarginSeconds,
  "compressed-audio sequence does not reserve four full periods plus bounded cue-start latency");
  requireCondition(compressedAudio.scriptPath === "Prg/mobile-compressed-audio-proof.prg",
    "compressed-audio proof script path changed unexpectedly");
  return { fixtures: [...byFormat.values()], invalid, sequence };
}

export function validateCompressedAudioProof({
  compressedAudio,
  packageSha256,
  apkSha256,
  platform,
  deviceModel,
  webView,
  records,
  loopCaptures,
  invalidAudioWarning,
}) {
  const manifest = validateCompressedAudioFixtureManifest(compressedAudio);
  requireCondition(sha256Pattern.test(packageSha256 ?? ""), "compressed-audio proof has no exact package SHA-256");
  requireCondition(sha256Pattern.test(apkSha256 ?? ""), "compressed-audio proof has no exact APK SHA-256");
  requireCondition(typeof platform === "string" && platform.includes("API 36"), `compressed-audio proof is not API 36: ${platform}`);
  requireCondition(typeof deviceModel === "string" && deviceModel.length > 0, "compressed-audio proof has no Android device model");
  requireCondition(webView !== null && typeof webView?.package === "string" && typeof webView?.version === "string"
    && webView.package.length > 0 && webView.version.length > 0, "compressed-audio proof has no exact Android WebView identity");
  requireCondition(Array.isArray(records), "mobile worklet event trace is missing");
  requireCondition(Array.isArray(loopCaptures), "mobile worklet loop-capture trace is missing");

  const fixtures = [];
  for (const expected of manifest.fixtures) {
    const expectedAsset = assetKey(expected.asset);
    const prepared = records.filter((record) => record.direction === "out" && record.kind === "prepared"
      && assetKey(record.asset) === expectedAsset);
    const plays = records.filter((record) => record.direction === "out" && record.kind === "play"
      && assetKey(record.asset) === expectedAsset);
    const captures = loopCaptures.filter((capture) => assetKey(capture.asset) === expectedAsset);
    requireCondition(prepared.length === 1, `${expected.format} must have exactly one real prepared-PCM event; got ${prepared.length}`);
    requireCondition(plays.length === 1, `${expected.format} must have exactly one real playback cue; got ${plays.length}`);
    requireCondition(captures.length === 1, `${expected.format} must have exactly one output-loop capture; got ${captures.length}`);

    const [ready] = prepared;
    const [play] = plays;
    const [capture] = captures;
    requireCondition(ready.lengthTicks === expected.expectedLengthTicks,
      `${expected.format} header/ready length mismatch: ${ready.lengthTicks} != ${expected.expectedLengthTicks}`);
    requireCondition(Number.isSafeInteger(ready.periodFrames) && ready.periodFrames > 0
      && Number.isSafeInteger(ready.outputRateHz) && ready.outputRateHz > 0
      && ready.sampleRate === ready.outputRateHz,
    `${expected.format} prepared PCM sample-rate or frame count is invalid`);
    const lengthFrames = Math.floor((expected.expectedLengthTicks * ready.outputRateHz + 30) / 60);
    requireCondition(ready.periodFrames === lengthFrames,
      `${expected.format} prepared PCM duration is not the header-derived tick length: ${ready.periodFrames} != ${lengthFrames}`);
    requireCondition(play.voice === ready.voice && play.track === "music" && play.loop === true
      && Number.isSafeInteger(play.cue) && play.cue > 0
      && Number.isSafeInteger(play.positionTicks) && play.positionTicks >= 0 && play.positionTicks < ready.lengthTicks,
    `${expected.format} playback cue was not the prepared looping voice at a valid cue-time position`);
    requireCondition(capture.voice === ready.voice && capture.track === play.track && capture.loop === true
      && capture.lengthTicks === expected.expectedLengthTicks && capture.startFrame === play.currentFrame,
    `${expected.format} output capture is not bound to the prepared looping cue`);
    requireCondition(capture.periodFrames === lengthFrames && capture.sampleRate === ready.outputRateHz
      && capture.targetFrames === lengthFrames * manifest.sequence.requiredRepeatCount
      && capture.capturedFrames === capture.targetFrames && capture.complete === true,
    `${expected.format} did not capture the bounded full-period loop window: ${JSON.stringify(capture)}`);
    requireCondition(Number.isSafeInteger(capture.startFrame) && Number.isSafeInteger(capture.firstOutputFrame)
      && Number.isSafeInteger(capture.stopFrame) && capture.firstOutputFrame === capture.startFrame
      && capture.stopFrame - capture.startFrame >= capture.targetFrames,
    `${expected.format} loop output did not remain active for four header-derived periods from its selected cue`);
    requireCondition(Number.isFinite(capture.outputPeak) && capture.outputPeak > 0.001,
      `${expected.format} loop output was silent or below the non-silence threshold`);
    requireCondition(Number.isFinite(capture.repeatMaxError) && capture.repeatMaxError <= 0.00001,
      `${expected.format} PCM did not repeat at the measured source-period boundary: ${capture.repeatMaxError}`);

    fixtures.push({
      format: expected.format,
      asset: expected.asset,
      fixtureSha256: expected.sha256,
      fixtureSize: expected.size,
      headerLengthTicks: expected.expectedLengthTicks,
      readyLengthTicks: ready.lengthTicks,
      sampleRateHz: ready.outputRateHz,
      periodFrames: ready.periodFrames,
      loop: play.loop,
      cueId: play.cue,
      startPositionTicks: play.positionTicks,
      observedOutputFrames: capture.capturedFrames,
      observedLoopSeconds: capture.periodFrames / capture.sampleRate,
      outputPeak: capture.outputPeak,
      maximumRepeatError: capture.repeatMaxError,
    });
  }

  const invalidAsset = assetKey(manifest.invalid.asset);
  const invalidPlays = records.filter((record) => record.direction === "out" && record.kind === "play"
    && assetKey(record.asset) === invalidAsset);
  const invalidPrepares = records.filter((record) => record.direction === "out" && record.kind === "prepared"
    && assetKey(record.asset) === invalidAsset);
  const invalidErrors = records.filter((record) => record.direction === "in" && record.kind === "error"
    && assetKey(record.asset) === invalidAsset);
  requireCondition(invalidPlays.length === 0 && invalidPrepares.length === 0
    && invalidErrors.every((record) => record.code === "format.unsupported"),
  `invalid-media control produced decoded/playback output or an unexpected worklet error: ${JSON.stringify({ invalidPlays, invalidPrepares, invalidErrors })}`);
  requireCondition(typeof invalidAudioWarning === "string" && invalidAudioWarning.includes("format.unsupported"),
    `mobile page did not surface the invalid-media format.unsupported diagnostic: ${String(invalidAudioWarning)}`);

  return {
    status: "observed",
    platform,
    deviceModel,
    webView: { package: webView.package, version: webView.version },
    packageSha256,
    apkSha256,
    capture: "proof-instrumented production AudioWorklet PCM output; not Android speaker/acoustic evidence",
    fixtures,
    unsupportedControl: {
      asset: manifest.invalid.asset,
      fixtureSha256: manifest.invalid.sha256,
      code: "format.unsupported",
      diagnostic: invalidAudioWarning,
      prepared: false,
      played: false,
    },
  };
}
