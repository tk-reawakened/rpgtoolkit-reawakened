import {
  COMPRESSED_AUDIO_CUE_START_LATENCY_MARGIN_SECONDS,
  COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
  COMPRESSED_AUDIO_FIXTURES,
  COMPRESSED_AUDIO_LOOP_SECONDS,
  COMPRESSED_AUDIO_REQUIRED_REPEAT_COUNT,
  COMPRESSED_AUDIO_START_KEY,
  INVALID_AUDIO_ASSET,
  INVALID_AUDIO_SHA256,
  INVALID_AUDIO_SIZE,
} from "./compressed-audio-proof-contract.mjs";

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
    requireCondition(fixture.sha256 === expected.sha256 && fixture.size === expected.size,
      `${expected.format} fixture does not match its independently pinned packaged-byte identity`);
    requireCondition(fixture.decoderInputSha256 === expected.decoderInputSha256
      && fixture.decoderInputSize === expected.decoderInputSize,
    `${expected.format} decoder input does not match its independently pinned size/SHA-256 identity`);
    requireCondition(fixture.expectedLengthTicks === COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
      `${expected.format} expected header length changed: ${fixture.expectedLengthTicks}`);
  }
  const invalid = compressedAudio.invalid;
  requireCondition(invalid !== null && typeof invalid === "object" && assetKey(invalid.asset) === assetKey(INVALID_AUDIO_ASSET),
    "invalid-media control fixture is missing or has the wrong asset path");
  requireCondition(invalid.sha256 === INVALID_AUDIO_SHA256 && invalid.size === INVALID_AUDIO_SIZE,
    "invalid-media control does not match its independently pinned size/SHA-256 identity");
  const sequence = compressedAudio.sequence;
  requireCondition(sequence?.startKey === COMPRESSED_AUDIO_START_KEY && !("initialDelaySeconds" in sequence),
    "compressed-audio sequence must start on the harness key gate after the SF3 capture, not on a timer");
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


export function validateAppleHostIdentity(identity) {
  requireCondition(identity !== null && typeof identity === "object", "Apple compressed-audio proof has no runtime host identity");
  if (identity.kind !== "macos-safari-page-runtime-authenticated" && identity.kind !== "capacitor-ios") {
    throw new Error(`Apple compressed-audio proof is not from macOS Safari or Capacitor iOS: ${String(identity.kind)}`);
  }
  requireCondition(typeof identity.userAgent === "string" && identity.userAgent.includes("AppleWebKit/"),
    "Apple compressed-audio proof has no raw Apple WebKit user agent");
  requireCondition(Array.isArray(identity.automationHints) && identity.automationHints.length === 0 && identity.webdriver !== true,
    "Apple compressed-audio proof indicates automated-browser execution");
  requireCondition(sha256Pattern.test(identity.playerSha256 ?? "") && sha256Pattern.test(identity.workletSha256 ?? ""),
    "Apple compressed-audio proof has no exact instrumented player/worklet artifact hashes");
  const buildIdentity = identity.buildIdentity;
  requireCondition(buildIdentity !== null && typeof buildIdentity === "object"
    && typeof buildIdentity.appId === "string" && buildIdentity.appId.length > 0
    && [buildIdentity.capacitorCoreVersion, buildIdentity.capacitorAppVersion,
      buildIdentity.capacitorDeviceVersion, buildIdentity.capacitorIosVersion, buildIdentity.capacitorCliVersion]
      .every((version) => typeof version === "string" && /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)),
  "Apple compressed-audio proof lacks exact app and Capacitor package versions");
  requireCondition(typeof identity.osVersion === "string" && identity.osVersion.length > 0,
    "Apple compressed-audio proof has no exact OS version");
  const userAgentWebkitVersion = identity.userAgent.match(/AppleWebKit\/([\d.]+)/u)?.[1] ?? null;
  requireCondition(typeof identity.webkitVersion === "string" && /^\d+(?:\.\d+)+$/.test(identity.webkitVersion)
    && identity.webkitVersionSource === "user-agent-applewebkit"
    && identity.webkitVersion === userAgentWebkitVersion,
  "Apple compressed-audio proof lacks an exact runtime AppleWebKit version from the user agent");
  if (identity.kind === "macos-safari-page-runtime-authenticated") {
    let pageUrl;
    try { pageUrl = new URL(identity.browserIdentity?.requestedPageUrl); } catch { pageUrl = null; }
    const runTokens = pageUrl?.searchParams.getAll("run") ?? [];
    const runToken = runTokens.length === 1 ? runTokens[0] : null;
    const userAgentSafariVersion = identity.userAgent.match(/Version\/([\d.]+).*Safari\//u)?.[1] ?? null;
    requireCondition(identity.capacitorPlatform === null
      && identity.browserName === "Safari (active page runtime challenge authenticated)"
      && typeof identity.browserVersion === "string" && identity.browserVersion.length > 0
      && identity.browserVersion === identity.browserIdentity?.safariVersion
      && identity.browserVersion === userAgentSafariVersion
      && identity.browserVersionSource === "same-host-osascript"
      && identity.browserIdentity?.source === "osascript-frontmost-safari-current-tab"
      && identity.browserIdentity.verified === true
      && identity.browserIdentity.binding === "active-safari-page-runtime-nonce-challenge"
      && identity.browserIdentity.pageRuntimeAuthenticated === true
      && identity.browserIdentity.authenticationScope === "Safari active-tab JavaScript nonce matched through Apple Events; the HTTP socket process itself is not attested."
      && identity.browserIdentity.frontmostBundleId === "com.apple.Safari"
      && /^[a-f0-9]{64}$/.test(runToken ?? "")
      && Array.from(pageUrl.searchParams.keys()).length === 1
      && identity.browserIdentity.runToken === runToken
      && typeof identity.browserIdentity.currentTabUrl === "string"
      && identity.browserIdentity.currentTabUrl === identity.browserIdentity.requestedPageUrl
      && pageUrl?.protocol === "http:" && pageUrl.hostname === "127.0.0.1"
      && pageUrl.pathname === "/" && pageUrl.hash === ""
      && identity.osVersionSource === "same-host-sw_vers"
      && buildIdentity.appVersion === null && buildIdentity.appBuild === null,
    "macOS Safari proof lacks an authenticated active-page runtime challenge or exact user-agent WebKit version");
  } else {
    const native = identity.nativeIdentity;
    const device = native?.deviceInfo;
    const app = native?.appInfo;
    requireCondition(identity.capacitorPlatform === "ios" && identity.osVersionSource === "capacitor-device-native"
      && identity.browserName === "WKWebView" && identity.browserVersion === identity.webkitVersion
      && identity.browserVersionSource === "user-agent-applewebkit"
      && native?.source === "capacitor-native-plugins"
      && device?.platform === "ios" && device.operatingSystem === "ios"
      && device.osVersion === identity.osVersion && device.webViewVersion === null
      && app?.id === buildIdentity.appId
      && typeof app.version === "string" && app.version.length > 0
      && typeof app.build === "string" && app.build.length > 0
      && buildIdentity.appVersion === app.version && buildIdentity.appBuild === app.build,
    "Capacitor iOS proof lacks matching native OS/app/build identity or exact user-agent WebKit version");
  }
  return identity;
}

function appleHostBelowSupportFloor(identity) {
  const version = identity.osVersion.match(/^(\d+)\.(\d+)(?:\.(\d+))?$/);
  requireCondition(version !== null, `Apple host OS version is not exact: ${identity.osVersion}`);
  const [floorMajor, floorMinor] = identity.kind === "macos-safari-page-runtime-authenticated" ? [15, 4] : [18, 4];
  const major = Number(version[1]);
  const minor = Number(version[2]);
  return major < floorMajor || major === floorMajor && minor < floorMinor;
}

export function validateAppleCompressedAudioProof(input) {
  requireCondition(input?.apkSha256 === undefined && input?.platform === undefined
    && input?.deviceModel === undefined && input?.webView === undefined,
  "Android proof fields cannot be relabeled as Apple host evidence");
  requireCondition(Number.isSafeInteger(input?.packageSize) && input.packageSize > 0,
    "Apple compressed-audio proof has no exact package size");
  const hostIdentity = input?.hostIdentity ?? { kind: "unverified-host" };
  const proof = validateCompressedAudioProofData({ ...input, hostIdentity }, true);
  try {
    validateAppleHostIdentity(hostIdentity);
  } catch (error) {
    return {
      ...proof,
      acceptanceStatus: "fail",
      hostIdentity,
      hostIdentityStatus: "unverified",
      hostIdentityFailure: String(error),
      packageSize: input.packageSize,
      capture: "proof-instrumented production AudioWorklet PCM output; not speaker/acoustic evidence",
    };
  }
  const belowSupportFloor = appleHostBelowSupportFloor(hostIdentity);
  const appleFormatCount = COMPRESSED_AUDIO_FIXTURES.length;
  const oggOutcomes = proof.fixtures.filter(({ format }) => format === "ogg-opus" || format === "ogg-vorbis");
  const acceptanceStatus = belowSupportFloor
    ? proof.fixtures.length === appleFormatCount && oggOutcomes.length === 2
      && oggOutcomes.every(({ status }) => status === "unsupported") ? "pass" : "fail"
    : proof.fixtures.length === appleFormatCount
      && proof.fixtures.every(({ status }) => status === "played") ? "pass" : "fail";
  return {
    ...proof,
    acceptanceStatus,
    hostIdentity,
    hostIdentityStatus: "verified",
    packageSize: input.packageSize,
    capture: "proof-instrumented production AudioWorklet PCM output; not speaker/acoustic evidence",
  };
}

function validateCompressedAudioProofData({
  compressedAudio,
  packageSha256,
  apkSha256,
  packagedAssetIntegrity,
  platform,
  deviceModel,
  webView,
  records,
  hostAudioDecodeInputs,
  loopCaptures,
  invalidAudioSilenceCaptures,
  unsupportedHostSilenceCaptures = [],
  invalidAudioWarning,
  hostIdentity = null,
}, appleHostNeutral = false) {
  const manifest = validateCompressedAudioFixtureManifest(compressedAudio);
  requireCondition(sha256Pattern.test(packageSha256 ?? ""), "compressed-audio proof has no exact package SHA-256");
  if (hostIdentity === null && !appleHostNeutral) {
    requireCondition(sha256Pattern.test(apkSha256 ?? ""), "compressed-audio proof has no exact APK SHA-256");
    requireCondition(typeof platform === "string" && platform.includes("API 36"), `compressed-audio proof is not API 36: ${platform}`);
    requireCondition(typeof deviceModel === "string" && deviceModel.length > 0, "compressed-audio proof has no Android device model");
    requireCondition(webView !== null && typeof webView?.package === "string" && typeof webView?.version === "string"
      && webView.package.length > 0 && webView.version.length > 0, "compressed-audio proof has no exact Android WebView identity");
  } else if (!appleHostNeutral) {
    validateAppleHostIdentity(hostIdentity);
  }
  const supportFloorVersion = typeof hostIdentity?.osVersion === "string"
    ? hostIdentity.osVersion.match(/^(\d+)\.(\d+)(?:\.\d+)?$/) : null;
  const supportFloor = hostIdentity?.kind === "macos-safari-page-runtime-authenticated" ? [15, 4]
    : hostIdentity?.kind === "capacitor-ios" ? [18, 4] : null;
  const olderAppleHost = supportFloor !== null && supportFloorVersion !== null
    && (Number(supportFloorVersion[1]) < supportFloor[0]
      || Number(supportFloorVersion[1]) === supportFloor[0] && Number(supportFloorVersion[2]) < supportFloor[1]);
  requireCondition(Array.isArray(records), "mobile worklet event trace is missing");
  requireCondition(Array.isArray(loopCaptures), "mobile worklet loop-capture trace is missing");
  requireCondition(Array.isArray(invalidAudioSilenceCaptures), "invalid-media isolated-silence trace is missing");
  requireCondition(Array.isArray(unsupportedHostSilenceCaptures), "older-host unsupported-format silence evidence is missing");
  requireCondition(Array.isArray(hostAudioDecodeInputs), "original host decoder input evidence is missing");
  requireCondition(Array.isArray(packagedAssetIntegrity), "compressed-audio package asset integrity evidence is missing");


  const integrityByFormat = new Map();
  for (const row of packagedAssetIntegrity) {
    requireCondition(row !== null && typeof row === "object" && typeof row.format === "string"
      && !integrityByFormat.has(row.format), `invalid or duplicate packaged audio asset integrity row: ${JSON.stringify(row)}`);
    integrityByFormat.set(row.format, row);
  }
  requireCondition(integrityByFormat.size === manifest.fixtures.length + 1,
    `packaged APK audio asset integrity rows are incomplete: ${[...integrityByFormat.keys()].join(", ")}`);

  const fixtures = [];
  requireCondition(hostAudioDecodeInputs.length === manifest.fixtures.length,
    `host decoder input evidence is incomplete or has unexpected assets: ${hostAudioDecodeInputs.length}`);
  const requestIds = hostAudioDecodeInputs.map((input) => input.requestId);
  requireCondition(requestIds.every((requestId) => typeof requestId === "string" && requestId.length > 0)
    && new Set(requestIds).size === requestIds.length,
  "host decoder request identities are missing or duplicated");
  for (const expected of manifest.fixtures) {
    const expectedAsset = assetKey(expected.asset);
    const integrity = integrityByFormat.get(expected.format);
    requireCondition(integrity !== undefined && assetKey(integrity.asset) === expectedAsset
      && integrity.sha256 === expected.sha256 && integrity.size === expected.size
      && integrity.formatIdentity === expected.format,
    `${expected.format} fixture bytes in the packaged APK do not match their format/size/SHA identity: ${JSON.stringify(integrity)}`);

    const inputs = hostAudioDecodeInputs.filter((input) => assetKey(input.asset) === expectedAsset
      && input.byteLength === expected.decoderInputSize && input.sha256 === expected.decoderInputSha256);
    const prepared = records.filter((record) => record.direction === "out" && record.kind === "prepared"
      && assetKey(record.asset) === expectedAsset);
    const readyEvents = records.filter((record) => record.direction === "in" && record.kind === "ready"
      && assetKey(record.asset) === expectedAsset);
    const plays = records.filter((record) => record.direction === "out" && record.kind === "play"
      && assetKey(record.asset) === expectedAsset);
    const captures = loopCaptures.filter((capture) => assetKey(capture.asset) === expectedAsset);
    const hostLoads = records.filter((record) => record.direction === "out" && record.kind === "load"
      && assetKey(record.asset) === expectedAsset);
    const hostErrors = records.filter((record) => record.direction === "in" && record.kind === "error"
      && assetKey(record.asset) === expectedAsset);
    const stops = records.filter((record) => record.direction === "out" && record.kind === "stop"
      && assetKey(record.asset) === expectedAsset);
    const hostSilence = unsupportedHostSilenceCaptures.filter((capture) => assetKey(capture.asset) === expectedAsset);
    if ((appleHostNeutral || hostIdentity !== null) && inputs.length === 1 && hostLoads.length === 1 && hostErrors.length === 1
      && typeof hostErrors[0].code === "string" && hostErrors[0].code.length > 0 && stops.length === 1
      && prepared.length === 0 && readyEvents.length === 0 && plays.length === 0 && captures.length === 0
      && hostSilence.length === 1) {
      const [input] = inputs;
      const [load] = hostLoads;
      const [error] = hostErrors;
      const [stop] = stops;
      const [silence] = hostSilence;
      requireCondition(load.requestId === input.requestId && error.requestId === input.requestId
        && load.assetDataByteLength === expected.size && load.assetBytesSha256 === expected.sha256
        && input.nodeIdentity === load.nodeIdentity && Number.isSafeInteger(input.contextId)
        && input.nodeIdentity.startsWith(`${input.contextId}:`) && input.voice === load.voice
        && input.resultRequestId === null && input.resultVoice === null && input.resultAsset === null
        && load.track === "music" && load.nodeIdentity === error.nodeIdentity && error.nodeIdentity === stop.nodeIdentity
        && load.voice === error.voice && error.voice === stop.voice
        && Number.isSafeInteger(load.seq) && load.seq < error.seq && error.seq < stop.seq,
      `${expected.format} decoder-error result is not bound to the exact request, packaged bytes, and same voice: ${JSON.stringify({ input, load, error, stop })}`);
      requireCondition(silence.nodeIdentity === load.nodeIdentity && silence.voice === load.voice
        && assetKey(silence.asset) === expectedAsset && silence.track === load.track
        && silence.startFrame === load.currentFrame && silence.stopFrame === stop.currentFrame
        && silence.firstOutputFrame === silence.startFrame && silence.frameSequenceValid === true
        && silence.complete === true && silence.isolated === true
        && Number.isSafeInteger(silence.capturedFrames) && silence.capturedFrames === silence.stopFrame - silence.startFrame
        && Number.isFinite(silence.sampleRate) && silence.sampleRate > 0
        && silence.capturedFrames >= silence.sampleRate * 0.25
        && Number.isFinite(silence.outputPeak) && silence.outputPeak >= 0,
      `${expected.format} decoder-error result lacks a complete isolated output capture: ${JSON.stringify(silence)}`);
      fixtures.push({
        format: expected.format, asset: expected.asset, fixtureSha256: integrity.sha256, fixtureSize: integrity.size,
        headerLengthTicks: expected.expectedLengthTicks, readyLengthTicks: null,
        status: error.code === "format.unsupported" && silence.outputPeak === 0 ? "unsupported" : "failed",
        code: error.code,
        requiredBySupportFloor: olderAppleHost && (expected.format === "ogg-opus" || expected.format === "ogg-vorbis"),
        sampleRateHz: silence.sampleRate,
        loop: false, observedSilenceFrames: silence.capturedFrames, outputPeak: silence.outputPeak,
      });
      continue;
    }
    requireCondition(inputs.length === 1, `${expected.format} must have exactly one observed input at the host decoder boundary; got ${inputs.length}`);
    requireCondition(prepared.length === 1, `${expected.format} must have exactly one real prepared-PCM event; got ${prepared.length}`);
    requireCondition(readyEvents.length === 1, `${expected.format} must have exactly one actual worklet ready event; got ${readyEvents.length}`);
    requireCondition(plays.length === 1, `${expected.format} must have exactly one real playback cue; got ${plays.length}`);
    requireCondition(captures.length === 1, `${expected.format} must have exactly one output-loop capture; got ${captures.length}`);
    const [input] = inputs;
    const [preparation] = prepared;
    const [ready] = readyEvents;
    const [play] = plays;
    const [capture] = captures;
    requireCondition(preparation.lengthTicks === expected.expectedLengthTicks && ready.lengthTicks === expected.expectedLengthTicks,
      `${expected.format} prepared/actual-ready length mismatch: ${preparation.lengthTicks}/${ready.lengthTicks} != ${expected.expectedLengthTicks}`);
    requireCondition(Number.isSafeInteger(preparation.periodFrames) && preparation.periodFrames > 0
      && Number.isSafeInteger(preparation.outputRateHz) && preparation.outputRateHz > 0
      && preparation.sampleRate === preparation.outputRateHz,
    `${expected.format} prepared PCM sample-rate or frame count is invalid`);
    const lengthFrames = Math.floor((expected.expectedLengthTicks * preparation.outputRateHz + 30) / 60);
    requireCondition(preparation.periodFrames === lengthFrames,
      `${expected.format} prepared PCM duration is not the header-derived tick length: ${preparation.periodFrames} != ${lengthFrames}`);
    requireCondition(typeof input.nodeIdentity === "string" && input.nodeIdentity === preparation.nodeIdentity
      && Number.isSafeInteger(input.contextId) && input.nodeIdentity.startsWith(`${input.contextId}:`)
      && preparation.nodeIdentity === ready.nodeIdentity
      && ready.nodeIdentity === play.nodeIdentity && play.nodeIdentity === capture.nodeIdentity
      && preparation.voice === ready.voice && ready.voice === play.voice
      && play.voice === capture.voice && preparation.track === "music" && Number.isSafeInteger(input.seq)
      && Number.isSafeInteger(preparation.seq) && Number.isSafeInteger(ready.seq) && Number.isSafeInteger(play.seq)
      && preparation.seq < ready.seq && ready.seq < play.seq
      && input.requestId === input.resultRequestId && input.requestId === preparation.requestId
      && input.voice === preparation.voice && input.resultVoice === preparation.voice
      && assetKey(input.asset) === expectedAsset && assetKey(input.resultAsset) === expectedAsset,
    `${expected.format} decoder input/result are not bound to the exact prepared voice, asset, and worklet playback`);
    requireCondition(play.track === "music" && play.loop === true
      && Number.isSafeInteger(play.cue) && play.cue > 0
      && Number.isSafeInteger(play.positionTicks) && play.positionTicks >= 0 && play.positionTicks < ready.lengthTicks,
    `${expected.format} playback cue was not the prepared looping voice at a valid cue-time position`);
    requireCondition(capture.track === play.track && capture.loop === true
      && capture.lengthTicks === expected.expectedLengthTicks && capture.startFrame === play.currentFrame,
    `${expected.format} output capture is not bound to the prepared looping cue`);
    requireCondition(capture.periodFrames === lengthFrames && capture.sampleRate === preparation.outputRateHz
      && capture.channelLayoutValid === true && capture.soleContributor === true
      && capture.targetFrames === lengthFrames * manifest.sequence.requiredRepeatCount
      && capture.capturedFrames === capture.targetFrames && capture.complete === true,
    `${expected.format} did not capture the bounded full-period loop from its sole prepared voice with its prepared channel layout: ${JSON.stringify(capture)}`);
    requireCondition(capture.frameSequenceValid === true && Number.isSafeInteger(capture.startFrame)
      && Number.isSafeInteger(capture.firstOutputFrame) && Number.isSafeInteger(capture.stopFrame)
      && capture.firstOutputFrame === capture.startFrame
      && capture.stopFrame - capture.startFrame >= capture.targetFrames,
    `${expected.format} loop output has a frame gap or did not remain active for four header-derived periods from its selected cue`);
    requireCondition(Number.isFinite(capture.outputPeak) && capture.outputPeak > 0.001,
      `${expected.format} loop output was silent or below the non-silence threshold`);
    const expectedPeriodSamples = lengthFrames * capture.channels;
    requireCondition(Number.isSafeInteger(capture.channels) && capture.channels > 0
      && Array.isArray(capture.periodStatistics) && capture.periodStatistics.length === 4
      && capture.periodStatistics.every((row, index) => row.period === index + 1
        && row.sampleCount === expectedPeriodSamples && Number.isFinite(row.rms) && row.rms > 0),
    `${expected.format} lacks full per-period sample-count and RMS evidence`);
    requireCondition(Array.isArray(capture.repeatComparisons) && capture.repeatComparisons.length === 3
      && capture.repeatComparisons.every((row, index) => row.fromPeriod === index + 1 && row.toPeriod === index + 2
        && row.sampleCount === expectedPeriodSamples && Number.isFinite(row.rmsError)
        && Number.isFinite(row.maxError) && row.maxError <= 0.00001),
    `${expected.format} lacks all three adjacent-period PCM comparisons`);
    requireCondition(Number.isFinite(capture.repeatMaxError) && capture.repeatMaxError <= 0.00001,
      `${expected.format} PCM did not repeat at the measured source-period boundary: ${capture.repeatMaxError}`);
    requireCondition(Number.isFinite(capture.sourceGain) && capture.sourceGain > 0
      && Number.isFinite(capture.sourceMaxError) && capture.sourceMaxError <= 0.001,
    `${expected.format} output does not match the selected prepared PCM at its cue offset: gain=${capture.sourceGain}, maxError=${capture.sourceMaxError}`);

    fixtures.push({
      status: "played",
      format: expected.format,
      asset: expected.asset,
      fixtureSha256: integrity.sha256,
      fixtureSize: integrity.size,
      headerLengthTicks: expected.expectedLengthTicks,
      requiredBySupportFloor: olderAppleHost && (expected.format === "ogg-opus" || expected.format === "ogg-vorbis"),
      readyLengthTicks: ready.lengthTicks,
      sampleRateHz: preparation.outputRateHz,
      periodFrames: preparation.periodFrames,
      loop: play.loop,
      cueId: play.cue,
      startPositionTicks: play.positionTicks,
      observedOutputFrames: capture.capturedFrames,
      observedLoopSeconds: capture.periodFrames / capture.sampleRate,
      outputPeak: capture.outputPeak,
      maximumRepeatError: capture.repeatMaxError,
      maximumSelectedPcmError: capture.sourceMaxError,
      periodStatistics: capture.periodStatistics.map(({ period, sampleCount, rms }) => ({ period, sampleCount, rms })),
      repeatComparisons: capture.repeatComparisons.map(({ fromPeriod, toPeriod, sampleCount, rmsError, maxError }) =>
        ({ fromPeriod, toPeriod, sampleCount, rmsError, maxError })),
    });
  }

  const invalidAsset = assetKey(manifest.invalid.asset);
  const invalidIntegrity = integrityByFormat.get("invalid");
  requireCondition(invalidIntegrity !== undefined && assetKey(invalidIntegrity.asset) === invalidAsset
    && invalidIntegrity.sha256 === manifest.invalid.sha256 && invalidIntegrity.size === manifest.invalid.size
    && invalidIntegrity.formatIdentity === "invalid",
  `invalid-control bytes in the packaged APK do not match their format/size/SHA identity: ${JSON.stringify(invalidIntegrity)}`);
  const invalidLoads = records.filter((record) => record.direction === "out" && record.kind === "load"
    && assetKey(record.asset) === invalidAsset);
  const invalidPlays = records.filter((record) => record.direction === "out" && record.kind === "play"
    && assetKey(record.asset) === invalidAsset);
  const invalidPrepares = records.filter((record) => record.direction === "out" && record.kind === "prepared"
    && assetKey(record.asset) === invalidAsset);
  const invalidErrors = records.filter((record) => record.direction === "in" && record.kind === "error"
    && assetKey(record.asset) === invalidAsset);
  const invalidStops = records.filter((record) => record.direction === "out" && record.kind === "stop"
    && assetKey(record.asset) === invalidAsset);
  requireCondition(invalidLoads.length === 1 && invalidErrors.length === 1 && invalidStops.length === 1
    && invalidErrors[0].code === "format.unsupported"
    && invalidLoads[0].assetDataByteLength === manifest.invalid.size
    && invalidLoads[0].assetBytesSha256 === manifest.invalid.sha256
    && invalidLoads[0].nodeIdentity === invalidErrors[0].nodeIdentity
    && invalidErrors[0].nodeIdentity === invalidStops[0].nodeIdentity
    && invalidLoads[0].voice === invalidErrors[0].voice && invalidErrors[0].voice === invalidStops[0].voice
    && invalidLoads[0].seq < invalidErrors[0].seq && invalidErrors[0].seq < invalidStops[0].seq
    && invalidPlays.length === 0 && invalidPrepares.length === 0,
  `invalid-media control lacks its same-node/voice unsupported load-to-error sequence with the expected decoder bytes: ${JSON.stringify({
    invalidLoads, invalidErrors, invalidStops, invalidPlays, invalidPrepares,
  })}`);
  requireCondition(invalidAudioSilenceCaptures.length === 1, `invalid-media control must have exactly one isolated silence capture; got ${invalidAudioSilenceCaptures.length}`);
  const [silence] = invalidAudioSilenceCaptures;
  requireCondition(silence.nodeIdentity === invalidLoads[0].nodeIdentity && silence.voice === invalidLoads[0].voice
    && assetKey(silence.asset) === invalidAsset && silence.track === invalidLoads[0].track
    && silence.startFrame === invalidLoads[0].currentFrame && silence.stopFrame === invalidStops[0].currentFrame
    && silence.firstOutputFrame === silence.startFrame && silence.frameSequenceValid === true
    && silence.complete === true && silence.isolated === true
    && Number.isSafeInteger(silence.capturedFrames) && silence.capturedFrames === silence.stopFrame - silence.startFrame
    && Number.isFinite(silence.sampleRate) && silence.sampleRate > 0
    && silence.capturedFrames >= silence.sampleRate * 0.25
    && silence.outputPeak === 0,
  `invalid-media control did not produce a complete isolated, continuous, measured-silence interval: ${JSON.stringify(silence)}`);
  requireCondition(typeof invalidAudioWarning === "string" && invalidAudioWarning.includes("format.unsupported"),
    `mobile page did not surface the invalid-media format.unsupported diagnostic: ${String(invalidAudioWarning)}`);

  return {
    status: "observed",
    platform: hostIdentity?.kind ?? platform,
    ...(hostIdentity === null ? {
      deviceModel,
      webView: { package: webView.package, version: webView.version },
      apkSha256,
      capture: "proof-instrumented production AudioWorklet PCM output; not Android speaker/acoustic evidence",
    } : {
      hostIdentity,
      playerSha256: hostIdentity.playerSha256,
      workletSha256: hostIdentity.workletSha256,
      capture: "proof-instrumented production AudioWorklet PCM output; not speaker/acoustic evidence",
    }),
    packageSha256,
    packagedAssetIntegrity,
    fixtures,
    unsupportedControl: {
      asset: manifest.invalid.asset,
      fixtureSha256: invalidIntegrity.sha256,
      fixtureSize: invalidIntegrity.size,
      code: invalidErrors[0].code,
      diagnostic: invalidAudioWarning,
      prepared: false,
      played: false,
      observedSilenceFrames: silence.capturedFrames,
      observedSilencePeak: silence.outputPeak,
    },
  };
}
export function validateCompressedAudioProof(input) {
  return validateCompressedAudioProofData(input);
}
